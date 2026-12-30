import { rmSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  SafeFileStoreOperationFilePort,
} from '../../../src/index.js';
import { testUuid } from '../../helpers/fixtures.js';
import { createStoreWithRoot } from '../../helpers/fs-fixtures.js';

describe('SafeFileStoreOperationFilePort adapter branches', () => {
  it('returns outside-root/empty results for unknown roots and throws mapped errors', async () => {
    const { temp, store, root } = await createStoreWithRoot();
    try {
      const port = new SafeFileStoreOperationFilePort(store, root);
      const stagingId = `stg-${'a'.repeat(32)}`;
      const inspection = await port.inspect({
        rootId: 'other-root',
        relativePath: `.staging/${stagingId}`,
        pathKind: 'directory',
        expectedMarker: 'm',
        expectedOperationId: testUuid(1),
      });
      expect(inspection).toMatchObject({ withinRoot: false, exists: false });
      await expect(
        port.remove({
          rootId: 'other-root',
          relativePath: `.staging/${stagingId}`,
          pathKind: 'directory',
          expectedMarker: 'm',
          expectedOperationId: testUuid(1),
        }),
      ).rejects.toMatchObject({ code: 'STAGING_OWNERSHIP_INVALID' });
      await expect(port.listRoot({ rootId: 'other-root' })).resolves.toEqual([]);
      await expect(port.listRoot({ rootId: root.rootId })).resolves.toEqual([]);

      rmSync(temp.path, { recursive: true, force: true });
      await expect(
        port.inspect({
          rootId: root.rootId,
          relativePath: `.staging/${stagingId}`,
          pathKind: 'directory',
        }),
      ).rejects.toMatchObject({ code: 'FILE_CHANGED' });
      await expect(port.listRoot({ rootId: root.rootId })).rejects.toMatchObject({
        code: 'FILE_CHANGED',
      });
    } finally {
      temp.cleanup();
    }
  });
});
