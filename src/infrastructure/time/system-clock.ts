import type { Clock } from '../../application/ports/clock.js';
import { isIsoTimestamp, type IsoTimestamp } from '../../shared/ids.js';

export function createSystemClock(): Clock {
  return {
    now(): IsoTimestamp {
      const value: string = new Date().toISOString();
      if (!isIsoTimestamp(value)) {
        throw new Error('system clock returned a non-canonical timestamp');
      }
      return value;
    },
  };
}
