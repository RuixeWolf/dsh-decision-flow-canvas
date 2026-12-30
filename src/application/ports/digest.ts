/** SHA-256 digest port used for canonical request digests and file checks. */
export interface DigestPort {
  sha256Hex(input: string | Uint8Array): string;
}
