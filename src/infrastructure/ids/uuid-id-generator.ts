import { randomUUID } from 'node:crypto';
import type { IdGenerator } from '../../application/ports/id-generator.js';
import { isUuid, type BusinessIdByKind, type BusinessIdKind } from '../../shared/ids.js';

export type RandomUuidSource = () => string;

/** Production ID generator; the UUID source is injectable for tests. */
export function createUuidIdGenerator(random: RandomUuidSource = randomUUID): IdGenerator {
  return {
    next<K extends BusinessIdKind>(kind: K): BusinessIdByKind[K] {
      void kind;
      const value = random();
      if (!isUuid(value)) {
        throw new TypeError('ID generator source must return a UUID');
      }
      return value as BusinessIdByKind[K];
    },
  };
}
