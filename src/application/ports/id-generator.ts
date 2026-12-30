import type { BusinessIdByKind, BusinessIdKind } from '../../shared/ids.js';

/**
 * Injected generator for branded business identifiers. Implementations must
 * return a fresh UUID for every call; native Session IDs are host-issued and
 * never come from this port.
 */
export interface IdGenerator {
  next<K extends BusinessIdKind>(kind: K): BusinessIdByKind[K];
}
