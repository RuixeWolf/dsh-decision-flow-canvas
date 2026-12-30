import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FILE_STORE_LIMITS,
  foldPathSegment,
  hasPathKeyCollision,
  parseRelativePath,
  resolveFileStoreLimits,
  validateFileStoreLimits,
  validateRelativePath,
  validateSnapshotId,
  validateStagingId,
  type FileStoreLimits,
} from '../../src/index.js';

function reasonOf(input: unknown, limits: Readonly<FileStoreLimits> = DEFAULT_FILE_STORE_LIMITS, options = {}) {
  const result = validateRelativePath(input, limits, options);
  expect(result.ok).toBe(false);
  if (result.ok) return null;
  expect(result.error.code).toBe('PATH_UNSAFE');
  return (result.error.params as { readonly reason?: string }).reason;
}

describe('FileStoreLimits', () => {
  it('exposes the Q7 defaults exactly', () => {
    expect(DEFAULT_FILE_STORE_LIMITS).toEqual({
      maxFileBytes: 256 * 1024 * 1024,
      maxTotalBytes: 2 * 1024 * 1024 * 1024,
      maxEntries: 20_000,
      maxPathUtf16CodeUnits: 1_024,
      maxDepth: 32,
    });
    expect(Object.isFrozen(DEFAULT_FILE_STORE_LIMITS)).toBe(true);
    expect(resolveFileStoreLimits()).toEqual(DEFAULT_FILE_STORE_LIMITS);
  });

  it('accepts positive safe-integer overrides and validates them strictly', () => {
    const resolved = resolveFileStoreLimits({
      maxFileBytes: 64,
      maxTotalBytes: 128,
      maxEntries: 2,
      maxPathUtf16CodeUnits: 16,
      maxDepth: 2,
    });
    expect(resolved).toEqual({
      maxFileBytes: 64,
      maxTotalBytes: 128,
      maxEntries: 2,
      maxPathUtf16CodeUnits: 16,
      maxDepth: 2,
    });
    expect(Object.isFrozen(resolved)).toBe(true);
    const valid = validateFileStoreLimits({ maxEntries: 5 });
    expect(valid.ok).toBe(true);

    for (const bad of [
      0,
      -1,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.MAX_SAFE_INTEGER,
      '1',
      null,
    ]) {
      expect(() =>
        resolveFileStoreLimits({ maxFileBytes: bad as unknown as number }),
      ).toThrowError();
      const checked = validateFileStoreLimits({
        maxDepth: bad as unknown as number,
      });
      expect(checked.ok).toBe(false);
      if (!checked.ok) {
        expect(checked.error.code).toBe('INVALID_REQUEST');
        expect((checked.error.params as { readonly field?: string }).field).toBe(
          'FileStoreLimits.maxDepth',
        );
      }
    }
    expect(() => resolveFileStoreLimits(null as never)).toThrowError();
    expect(() => resolveFileStoreLimits([] as never)).toThrowError();
    expect(validateFileStoreLimits({ maxEntries: 1 }).ok).toBe(true);
  });
});

describe('strict relative path policy', () => {
  it('accepts valid Unicode, spaces and boundary length/depth paths', () => {
    const valid = [
      'report.md',
      'artifacts/方案 草稿/final v2.txt',
      '资料/日本語/한국어/😀.md',
      'a/b/c',
      'CONSOLE.txt',
      '.hidden',
    ];
    for (const path of valid) {
      const parsed = parseRelativePath(path, DEFAULT_FILE_STORE_LIMITS);
      expect(parsed.displayPath).toBe(path);
      expect(parsed.segments.join('/')).toBe(path);
      expect(parsed.pathKey.length).toBeGreaterThan(0);
    }
    const exactLength = 'x'.repeat(DEFAULT_FILE_STORE_LIMITS.maxPathUtf16CodeUnits);
    expect(parseRelativePath(exactLength, DEFAULT_FILE_STORE_LIMITS).displayPath).toBe(exactLength);
    const exactDepth = Array.from(
      { length: DEFAULT_FILE_STORE_LIMITS.maxDepth },
      (_, index) => `d${index}`,
    ).join('/');
    expect(parseRelativePath(exactDepth, DEFAULT_FILE_STORE_LIMITS).segments).toHaveLength(32);
    expect(
      parseRelativePath('length-é', DEFAULT_FILE_STORE_LIMITS).displayPath,
    ).toBe('length-é');
  });

  it('rejects every forbidden Windows/POSIX alias and traversal form with safe reasons', () => {
    const cases: readonly [unknown, string][] = [
      [7, 'invalid_type'],
      ['', 'empty'],
      ['x'.repeat(1_025), 'too_long'],
      ['ok\u0000bad', 'control_character'],
      ['ok\nbad', 'control_character'],
      ['ok\u007fbad', 'control_character'],
      ['/abs/path', 'absolute'],
      ['C:relative', 'drive_or_unc'],
      ['C:\\outside.txt', 'drive_or_unc'],
      ['\\\\server\\share\\file', 'drive_or_unc'],
      ['//server/share/file', 'drive_or_unc'],
      ['a\\b', 'backslash'],
      ['a//b', 'empty_segment'],
      ['a/', 'empty_segment'],
      ['a/./b', 'dot_segment'],
      ['../outside.txt', 'dot_segment'],
      ['artifacts/../../outside.txt', 'dot_segment'],
      ['report.txt:secret', 'ads_colon'],
      ['bad<name', 'forbidden_character'],
      ['bad>name', 'forbidden_character'],
      ['bad"name', 'forbidden_character'],
      ['bad|name', 'forbidden_character'],
      ['bad?name', 'forbidden_character'],
      ['bad*name', 'forbidden_character'],
      ['CON', 'reserved_name'],
      ['con.txt', 'reserved_name'],
      ['NUL.tar.gz', 'reserved_name'],
      ['aux .txt', 'reserved_name'],
      ['COM1', 'reserved_name'],
      ['lpt9.log', 'reserved_name'],
      ['trailing-dot.', 'trailing_dot_or_space'],
      ['trailing-space ', 'trailing_dot_or_space'],
      ['dir./file', 'trailing_dot_or_space'],
      ['dir /file', 'trailing_dot_or_space'],
      ['.staging/x', 'reserved_service_path'],
      ['snapshots/x', 'reserved_service_path'],
      ['SNAPSHOTS/x', 'reserved_service_path'],
      [Array.from({ length: 33 }, (_, index) => `d${index}`).join('/'), 'too_deep'],
    ];
    for (const [input, expectedReason] of cases) {
      expect(reasonOf(input), String(input)).toBe(expectedReason);
    }
    expect(reasonOf('a/.meta/x', DEFAULT_FILE_STORE_LIMITS, { forbidDotMeta: true })).toBe(
      'reserved_service_path',
    );
    expect(
      parseRelativePath('a/.meta/x', DEFAULT_FILE_STORE_LIMITS).displayPath,
    ).toBe('a/.meta/x');
  });

  it('enforces injected path/depth limits with exact boundaries', () => {
    const limits = resolveFileStoreLimits({ maxPathUtf16CodeUnits: 5, maxDepth: 2 });
    expect(parseRelativePath('a/b', limits).displayPath).toBe('a/b');
    expect(parseRelativePath('12345', limits).displayPath).toBe('12345');
    expect(reasonOf('123456', limits)).toBe('too_long');
    expect(parseRelativePath('a/b', limits).displayPath).toBe('a/b');
    expect(reasonOf('a/b/c', limits)).toBe('too_deep');
  });
});

describe('path keys and collision handling', () => {
  it('normalizes NFC and folds case locale-independently for common Unicode cases', () => {
    const composed = 'Caf\u00e9.md';
    const decomposed = 'Cafe\u0301.md';
    expect(parseRelativePath(composed, DEFAULT_FILE_STORE_LIMITS).pathKey).toBe(
      parseRelativePath(decomposed, DEFAULT_FILE_STORE_LIMITS).pathKey,
    );
    expect(parseRelativePath('Report.md', DEFAULT_FILE_STORE_LIMITS).pathKey).toBe(
      parseRelativePath('report.md', DEFAULT_FILE_STORE_LIMITS).pathKey,
    );
    expect(parseRelativePath('Straße.md', DEFAULT_FILE_STORE_LIMITS).pathKey).toBe(
      parseRelativePath('STRASSE.md', DEFAULT_FILE_STORE_LIMITS).pathKey,
    );
    expect(foldPathSegment('Σ')).toBe(foldPathSegment('σ'));
    expect(foldPathSegment('ς')).toBe(foldPathSegment('σ'));
    expect(foldPathSegment('İ')).not.toBe(foldPathSegment('i'));
    expect(foldPathSegment('ẞ')).toBe(foldPathSegment('ß'));
    expect(parseRelativePath('A/B', DEFAULT_FILE_STORE_LIMITS).pathKey).toBe('a/b');
    expect(parseRelativePath('A/B', DEFAULT_FILE_STORE_LIMITS).displayPath).toBe('A/B');
    expect(
      hasPathKeyCollision([
        { pathKey: 'a' },
        { pathKey: 'a' },
      ]),
    ).toBe(true);
    expect(hasPathKeyCollision([{ pathKey: 'a' }, { pathKey: 'b' }])).toBe(false);
  });

  it('validates snapshot and staging identifiers strictly', () => {
    expect(validateSnapshotId('snapshot-2026.12.29_a', DEFAULT_FILE_STORE_LIMITS)).toEqual({
      ok: true,
      value: 'snapshot-2026.12.29_a',
    });
    for (const bad of ['', '../escape', 'a/b', '.hidden', 'trailing.', 'x'.repeat(129), 'snapshots', 'C:bad']) {
      const result = validateSnapshotId(bad, DEFAULT_FILE_STORE_LIMITS);
      expect(result.ok, bad).toBe(false);
      if (!result.ok) expect(result.error.code).toBe('PATH_UNSAFE');
    }
    const generated = `stg-${'a'.repeat(32)}`;
    expect(validateStagingId(generated, DEFAULT_FILE_STORE_LIMITS)).toEqual({
      ok: true,
      value: generated,
    });
    for (const bad of ['', 'caller-id', 'stg-xyz', '../stg', generated.toUpperCase()]) {
      const result = validateStagingId(bad, DEFAULT_FILE_STORE_LIMITS);
      expect(result.ok, bad).toBe(false);
    }
  });
});
