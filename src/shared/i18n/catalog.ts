import { CAPABILITY_KEYS } from '../capability.js';
import { ERROR_CODES, ERROR_PARAM_KEYS, type ErrorCode } from '../errors/error-codes.js';
import { err, ok, type Result } from '../result.js';
import { CAPABILITY_STATUSES } from '../vocabulary.js';

export const MESSAGE_LOCALES = ['zh-CN', 'en'] as const;
export type MessageLocale = (typeof MESSAGE_LOCALES)[number];

export type MessageCatalog = Readonly<Record<string, string>>;

export interface CatalogSet {
  readonly 'zh-CN': MessageCatalog;
  readonly en: MessageCatalog;
}

const PLACEHOLDER_PATTERN = /\{([A-Za-z][A-Za-z0-9_]*)\}/g;

function readJsonString(source: string, start: number): { readonly value: string; readonly end: number } | null {
  if (source[start] !== '"') return null;
  let index = start + 1;
  while (index < source.length) {
    const code = source.charAt(index);
    if (code === '\\') {
      index += 2;
      continue;
    }
    if (code === '"') {
      const raw = source.slice(start, index + 1);
      try {
        const decoded: unknown = JSON.parse(raw);
        if (typeof decoded !== 'string') return null;
        return { value: decoded, end: index + 1 };
      } catch {
        return null;
      }
    }
    if (code.charCodeAt(0) < 0x20) return null;
    index += 1;
  }
  return null;
}

/**
 * Parses a flat JSON message catalog without silently accepting duplicate
 * keys (JSON.parse alone keeps the last duplicate). Only string-to-string
 * objects are accepted.
 */
export function parseCatalogJson(
  source: string,
): Result<MessageCatalog, readonly string[]> {
  const issues: string[] = [];
  const catalog: Record<string, string> = {};
  let index = 0;
  const length = source.length;

  const skipWhitespace = (): void => {
    while (index < length && /\s/.test(source.charAt(index))) index += 1;
  };

  const fail = (message: string): Result<MessageCatalog, readonly string[]> => err([...issues, message]);

  index = 0;
  skipWhitespace();
  if (source.charAt(index) !== '{') return fail('catalog must be a JSON object');
  index += 1;
  skipWhitespace();
  if (source.charAt(index) === '}') {
    index += 1;
    skipWhitespace();
    if (index !== length) return fail(`unexpected trailing content at offset ${index}`);
    return ok(Object.freeze(catalog));
  }

  let closed = false;
  while (index < length) {
    skipWhitespace();
    const keyToken = readJsonString(source, index);
    if (keyToken === null) return fail(`expected a string key at offset ${index}`);
    const key = keyToken.value;
    index = keyToken.end;
    if (Object.hasOwn(catalog, key)) issues.push(`duplicate key "${key}"`);
    if (key.length === 0) issues.push('empty message key');

    skipWhitespace();
    if (source.charAt(index) !== ':') return fail(`expected ":" after key "${key}" at offset ${index}`);
    index += 1;
    skipWhitespace();

    const valueToken = readJsonString(source, index);
    if (valueToken === null) return fail(`message for "${key}" must be a string at offset ${index}`);
    index = valueToken.end;
    if (valueToken.value.length === 0) issues.push(`empty message for "${key}"`);
    if (!Object.hasOwn(catalog, key)) catalog[key] = valueToken.value;

    skipWhitespace();
    const separator = source.charAt(index);
    if (separator === ',') {
      index += 1;
      skipWhitespace();
      if (source.charAt(index) === '}') return fail('trailing comma in catalog');
      continue;
    }
    if (separator === '}') {
      index += 1;
      closed = true;
      break;
    }
    return fail(`expected "," or "}" at offset ${index}`);
  }

  if (!closed) return fail('unterminated catalog object');
  skipWhitespace();
  if (index !== length) return fail(`unexpected trailing content at offset ${index}`);
  if (issues.length > 0) return err(issues);
  return ok(Object.freeze(catalog));
}

export function extractPlaceholders(message: string): readonly string[] {
  const names = new Set<string>();
  for (const match of message.matchAll(PLACEHOLDER_PATTERN)) {
    const name = match[1];
    if (name !== undefined) names.add(name);
  }
  return [...names].sort();
}

function sameStringSet(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, position) => value === right[position]);
}

export function requiredMessageKeys(): readonly string[] {
  return [
    ...ERROR_CODES.map((code) => `error.${code}`),
    ...CAPABILITY_STATUSES.map((status) => `capability.status.${status}`),
    ...CAPABILITY_KEYS.map((key) => `capability.name.${key}`),
  ];
}

/**
 * Validates both catalogs together: identical key sets, every error code and
 * capability message present twice, matching placeholder sets per key, and
 * error messages exposing exactly the typed parameters declared for the code.
 */
export function validateCatalogSet(catalogs: CatalogSet): readonly string[] {
  const issues: string[] = [];
  const locales: readonly MessageLocale[] = MESSAGE_LOCALES;
  const [zh, en] = [catalogs['zh-CN'], catalogs.en];

  for (const key of requiredMessageKeys()) {
    for (const locale of locales) {
      const catalog = catalogs[locale];
      if (!Object.hasOwn(catalog, key)) issues.push(`${locale}: missing required key "${key}"`);
    }
  }

  const zhKeys = new Set(Object.keys(zh));
  const enKeys = new Set(Object.keys(en));
  for (const key of zhKeys) {
    if (!enKeys.has(key)) issues.push(`en: missing key "${key}" present in zh-CN`);
  }
  for (const key of enKeys) {
    if (!zhKeys.has(key)) issues.push(`zh-CN: missing key "${key}" present in en`);
  }

  for (const key of zhKeys) {
    if (!enKeys.has(key)) continue;
    for (const locale of locales) {
      const value = catalogs[locale][key];
      if (typeof value !== 'string' || value.length === 0) {
        issues.push(`${locale}: message "${key}" must be a non-empty string`);
      }
    }
    const zhValue = zh[key];
    const enValue = en[key];
    if (typeof zhValue !== 'string' || typeof enValue !== 'string') continue;
    const zhPlaceholders = extractPlaceholders(zhValue);
    const enPlaceholders = extractPlaceholders(enValue);
    if (!sameStringSet(zhPlaceholders, enPlaceholders)) {
      issues.push(`${key}: placeholder sets differ between zh-CN and en`);
    }
    if (key.startsWith('error.')) {
      const code = key.slice('error.'.length) as ErrorCode;
      if ((ERROR_CODES as readonly string[]).includes(code)) {
        const expected = [...ERROR_PARAM_KEYS[code]].sort();
        if (!sameStringSet(zhPlaceholders, expected)) {
          issues.push(`${key}: zh-CN placeholders do not match declared error params`);
        }
        if (!sameStringSet(enPlaceholders, expected)) {
          issues.push(`${key}: en placeholders do not match declared error params`);
        }
      }
    } else if (zhPlaceholders.length > 0 || enPlaceholders.length > 0) {
      issues.push(`${key}: capability messages must not contain placeholders`);
    }
  }

  return [...new Set(issues)].sort();
}
