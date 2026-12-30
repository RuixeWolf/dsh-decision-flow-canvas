/** JSON value shapes accepted by persistence and boundary schemas. */
export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | readonly JsonValue[] | { readonly [key: string]: JsonValue };
export type JsonObject = { readonly [key: string]: JsonValue };

function canonicalize(value: JsonValue): string {
  if (value === undefined) {
    throw new TypeError('JSON values must not contain undefined');
  }
  if (value === null) return 'null';
  if (typeof value === 'string' || typeof value === 'boolean') {
    return JSON.stringify(value) as string;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new TypeError('JSON numbers must be finite');
    }
    // ECMAScript Number serialization is the I-JSON number subset used by
    // RFC 8785; JSON.stringify(-0) also yields "0".
    return JSON.stringify(value) as string;
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalize(item as JsonValue)).join(',')}]`;
  }
  const record = value as { readonly [key: string]: JsonValue };
  // Default sort compares UTF-16 code units, matching RFC 8785 section 3.2.3.
  const keys = Object.keys(record).sort();
  return `{${keys
    .map((key) => `${JSON.stringify(key) as string}:${canonicalize(record[key] as JsonValue)}`)
    .join(',')}}`;
}

/**
 * RFC 8785 JSON Canonicalization Scheme (JCS) target for safe integers,
 * finite numbers and Unicode strings: object keys are sorted recursively by
 * UTF-16 code units, array order is preserved, no insignificant whitespace is
 * emitted, and unsupported values fail closed instead of being dropped.
 */
export function canonicalJson(value: JsonValue): string {
  return canonicalize(value);
}
