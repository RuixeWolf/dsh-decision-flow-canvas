import { createHash } from 'node:crypto';
import type { DigestPort } from '../../application/ports/digest.js';

export const sha256Digest: DigestPort = {
  sha256Hex(input: string | Uint8Array): string {
    return createHash('sha256').update(input).digest('hex');
  },
};
