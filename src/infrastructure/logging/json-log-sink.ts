import type { LogSink } from '../../application/ports/logger.js';

/** Minimal JSON Lines sink: one allowlisted record per line. */
export function createJsonLogSink(writeLine: (line: string) => void): LogSink {
  return {
    write(line: string): void {
      writeLine(`${line}\n`);
    },
  };
}
