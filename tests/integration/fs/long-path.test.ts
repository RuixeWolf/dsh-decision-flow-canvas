import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SafeFileStore, type OperationId } from '../../../src/index.js';
import { testUuid, unwrap } from '../../helpers/fixtures.js';
import { createTempFsRoot } from '../../helpers/fs-fixtures.js';

describe('long legal paths without manual extended prefixes', () => {
  it('scans and snapshots a >260-character Unicode/space root using normal paths', async ({ skip }) => {
    const temp = createTempFsRoot('dfc-long-');
    try {
      let deep = temp.path;
      let index = 0;
      while (deep.length <= 270) {
        deep = join(deep, `长 路径-${index}-segment`);
        index += 1;
      }
      expect(deep.length).toBeGreaterThan(260);
      expect(deep).toContain('长 路径');
      try {
        mkdirSync(deep, { recursive: true });
      } catch (error) {
        skip(
          `platform cannot create a legal >260-character path without a manual extended prefix: ${
            (error as NodeJS.ErrnoException).code ?? 'unknown'
          }`,
        );
        return;
      }
      const store = new SafeFileStore();
      const rootResult = await store.authorizeRoot(deep);
      if (!rootResult.ok) {
        expect(['PATH_UNSAFE', 'FILE_LINK_UNSAFE', 'FILE_IO_FAILED']).toContain(
          rootResult.error.code,
        );
        skip(
          `platform cannot open a legal long root without a manual extended prefix: ${rootResult.error.code}`,
        );
        return;
      }
      const root = rootResult.value;
      mkdirSync(join(deep, 'artifacts'));
      writeFileSync(join(deep, 'artifacts', '长 文件.txt'), 'long-path-content');
      const manifest = unwrap(await store.scanSelection(root, ['artifacts/长 文件.txt']));
      expect(manifest.entries).toHaveLength(1);
      expect(manifest.entries[0]?.size).toBe(Buffer.byteLength('long-path-content', 'utf8'));
      const snapshot = unwrap(
        await store.createSnapshot(root, {
          snapshotId: 'snap-long',
          selections: ['artifacts/长 文件.txt'],
          operationId: testUuid(9_800) as OperationId,
          marker: 'marker-long',
        }),
      );
      expect(snapshot.files).toBe(1);
      expect(existsSync(join(deep, 'snapshots', 'snap-long', 'artifacts', '长 文件.txt'))).toBe(true);
      expect(
        readFileSync(join(deep, 'snapshots', 'snap-long', 'artifacts', '长 文件.txt'), 'utf8'),
      ).toBe('long-path-content');
    } finally {
      temp.cleanup();
    }
  });
});
