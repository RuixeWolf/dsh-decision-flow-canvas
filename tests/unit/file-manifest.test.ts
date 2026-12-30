import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FILE_STORE_LIMITS,
  FILE_MANIFEST_SCHEMA_VERSION,
  canonicalJson,
  canonicalManifestJson,
  computeManifestHash,
  createFileManifest,
  normalizeFileManifest,
  sha256Digest,
  type FileManifest,
  type FileManifestEntry,
} from '../../src/index.js';

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

const EXAMPLE_MANIFEST: FileManifest = {
  schemaVersion: FILE_MANIFEST_SCHEMA_VERSION,
  entries: [
    {
      pathKey: 'docs/readme.md',
      displayPath: 'docs/README.md',
      kind: 'file',
      size: 5,
      sha256: sha256('hello'),
    },
    {
      pathKey: 'notes.txt',
      displayPath: 'notes.txt',
      kind: 'file',
      size: 5,
      sha256: sha256('world'),
    },
  ],
};

const EXAMPLE_MANIFEST_HASH =
  '2bba37f38ae3e2ee820fc414e28ff05671aaa7f05a0cb536ee0aaa5ba61605fd';

describe('RFC 8785 target canonical JSON', () => {
  it('matches the RFC sample vector and sorts keys by UTF-16 code units', () => {
    const inputString = '€$\u000f\nA\'B"\\\\"/';
    const canonical = canonicalJson({
      numbers: [Number('333333333.33333329'), 1e30, 4.5, 0.002, 1e-27],
      string: inputString,
      literals: [null, true, false],
    });
    expect(canonical).toBe(
      `{"literals":[null,true,false],"numbers":[333333333.3333333,1e+30,4.5,0.002,1e-27],"string":${JSON.stringify(inputString)}}`,
    );
    const ordered = canonicalJson({
      '\ufb33': 'hebrew',
      '😀': 'emoji',
      ö: 'o',
      '1': 'one',
      '\r': 'cr',
      '€': 'euro',
    });
    expect(ordered.indexOf('"\\r"')).toBeLessThan(ordered.indexOf('"1"'));
    expect(ordered.indexOf('"1"')).toBeLessThan(ordered.indexOf('"ö"'));
    expect(ordered.indexOf('"ö"')).toBeLessThan(ordered.indexOf('"€"'));
    expect(ordered.indexOf('"€"')).toBeLessThan(ordered.indexOf('"\ufb33"'));
    // U+1F600 is encoded as a UTF-16 surrogate pair (D83D DE00); D83D sorts
    // before U+FB33 by UTF-16 code units, as required by RFC 8785.
    expect(ordered.indexOf('"😀"')).toBeLessThan(ordered.indexOf('"\ufb33"'));
  });

  it('is deterministic for nested objects, reordered keys and large safe integers', () => {
    const left = {
      z: { b: 2, a: 1 },
      a: [3, { y: 2, x: 1 }],
      n: 9_007_199_254_740_991,
      zero: -0,
    };
    const right = {
      zero: 0,
      n: 9_007_199_254_740_991,
      a: [3, { x: 1, y: 2 }],
      z: { a: 1, b: 2 },
    };
    expect(canonicalJson(left)).toBe(
      '{"a":[3,{"x":1,"y":2}],"n":9007199254740991,"z":{"a":1,"b":2},"zero":0}',
    );
    expect(canonicalJson(left)).toBe(canonicalJson(right));
    expect(canonicalJson(['b', 'a'])).toBe('["b","a"]');
  });

  it('rejects unsupported non-finite or undefined values instead of dropping them', () => {
    expect(() => canonicalJson(Number.NaN as never)).toThrowError(TypeError);
    expect(() => canonicalJson(Number.POSITIVE_INFINITY as never)).toThrowError(TypeError);
    expect(() => canonicalJson(undefined as never)).toThrowError(TypeError);
    expect(() => canonicalJson({ a: undefined } as never)).toThrowError(TypeError);
  });
});

describe('reproducible file manifests', () => {
  it('sorts entries by path key and produces the documented example hash', () => {
    const manifest = createFileManifest([...EXAMPLE_MANIFEST.entries].reverse());
    expect(manifest.entries.map((entry) => entry.displayPath)).toEqual([
      'docs/README.md',
      'notes.txt',
    ]);
    expect(manifest).toEqual(EXAMPLE_MANIFEST);
    expect(normalizeFileManifest(manifest, DEFAULT_FILE_STORE_LIMITS)).toEqual(
      EXAMPLE_MANIFEST,
    );
    expect(computeManifestHash(manifest, sha256Digest, DEFAULT_FILE_STORE_LIMITS)).toBe(
      EXAMPLE_MANIFEST_HASH,
    );
    const safetyDoc = readFileSync(
      fileURLToPath(new URL('../../docs/development/FILE-SAFETY.md', import.meta.url)),
      'utf8',
    );
    expect(safetyDoc).toContain(EXAMPLE_MANIFEST_HASH);
    expect(safetyDoc).toContain(canonicalManifestJson(EXAMPLE_MANIFEST, DEFAULT_FILE_STORE_LIMITS));
  });

  it('hashes only fixed schema and entry fields, ignoring timestamps, permissions and absolute paths', () => {
    const contaminated = {
      ...EXAMPLE_MANIFEST,
      generatedAt: '2026-12-29T00:00:00.000Z',
      absoluteRoot: 'C:\\Users\\secret\\project',
      permissions: '0755',
      entries: EXAMPLE_MANIFEST.entries.map((entry) => ({
        ...entry,
        mtimeNs: '123456789',
        mode: '100644',
        absolutePath: `C:\\secret\\${entry.displayPath}`,
      })),
    } as unknown as FileManifest;
    const canonical = canonicalManifestJson(contaminated, DEFAULT_FILE_STORE_LIMITS);
    expect(canonical).not.toContain('secret');
    expect(canonical).not.toContain('2026');
    expect(canonical).not.toContain('mtime');
    expect(canonical).not.toContain('permissions');
    expect(canonical).toBe(
      '{"entries":[{"displayPath":"docs/README.md","kind":"file","pathKey":"docs/readme.md","sha256":"2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824","size":5},{"displayPath":"notes.txt","kind":"file","pathKey":"notes.txt","sha256":"486ea46224d1bb4fb680f34f7c9ad96a8f24ec88be73ea8e5a6c65260e9cb8a7","size":5}],"schemaVersion":1}',
    );
    expect(normalizeFileManifest(contaminated, DEFAULT_FILE_STORE_LIMITS)).toEqual(
      EXAMPLE_MANIFEST,
    );
  });

  it('changes the manifest hash when content, path or size changes', () => {
    const original = computeManifestHash(
      EXAMPLE_MANIFEST,
      sha256Digest,
      DEFAULT_FILE_STORE_LIMITS,
    );
    const changed = {
      ...EXAMPLE_MANIFEST,
      entries: EXAMPLE_MANIFEST.entries.map((entry, index) =>
        index === 1 ? { ...entry, sha256: sha256('world!') } : entry,
      ),
    };
    expect(computeManifestHash(changed, sha256Digest, DEFAULT_FILE_STORE_LIMITS)).not.toBe(
      original,
    );
  });

  it('rejects malformed, unsorted, duplicate or colliding manifests', () => {
    const invalid: unknown[] = [
      null,
      { schemaVersion: 2, entries: [] },
      { schemaVersion: 1, entries: 'bad' },
      { schemaVersion: 1, entries: [{ ...EXAMPLE_MANIFEST.entries[0], sha256: 'bad' }] },
      { schemaVersion: 1, entries: [{ ...EXAMPLE_MANIFEST.entries[0], size: -1 }] },
      { schemaVersion: 1, entries: [{ ...EXAMPLE_MANIFEST.entries[0], kind: 'directory' }] },
      { schemaVersion: 1, entries: [{ ...EXAMPLE_MANIFEST.entries[0], pathKey: 'wrong' }] },
      { schemaVersion: 1, entries: [{ ...EXAMPLE_MANIFEST.entries[0], displayPath: '../escape' }] },
      { schemaVersion: 1, entries: [null] },
      { schemaVersion: 1, entries: [...EXAMPLE_MANIFEST.entries].reverse() },
      { schemaVersion: 1, entries: [EXAMPLE_MANIFEST.entries[0], EXAMPLE_MANIFEST.entries[0]] },
    ];
    for (const value of invalid) {
      expect(() =>
        normalizeFileManifest(value as FileManifest, DEFAULT_FILE_STORE_LIMITS),
      ).toThrowError();
    }
    expect(() =>
      normalizeFileManifest(EXAMPLE_MANIFEST, {
        ...DEFAULT_FILE_STORE_LIMITS,
        maxEntries: 1,
      }),
    ).toThrowError();
    const customDigest = { sha256Hex: () => 'a'.repeat(64) };
    expect(computeManifestHash(EXAMPLE_MANIFEST, customDigest, DEFAULT_FILE_STORE_LIMITS)).toBe(
      'a'.repeat(64),
    );
    const entry: FileManifestEntry = EXAMPLE_MANIFEST.entries[0] as FileManifestEntry;
    expect(createFileManifest([entry]).schemaVersion).toBe(1);
  });
});
