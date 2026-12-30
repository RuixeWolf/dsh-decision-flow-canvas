import type { IsoTimestamp } from '../../shared/ids.js';

/** Injected time source; production code never reads the wall clock directly. */
export interface Clock {
  now(): IsoTimestamp;
}
