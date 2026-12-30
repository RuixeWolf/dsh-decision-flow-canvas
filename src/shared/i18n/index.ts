import zhCNJson from './zh-CN.json' with { type: 'json' };
import enJson from './en.json' with { type: 'json' };
import type { CapabilityKey } from '../capability.js';
import type { ErrorCode } from '../errors/error-codes.js';
import type { CapabilityStatus } from '../vocabulary.js';
import {
  extractPlaceholders,
  parseCatalogJson,
  requiredMessageKeys,
  validateCatalogSet,
  MESSAGE_LOCALES,
  type CatalogSet,
  type MessageCatalog,
  type MessageLocale,
} from './catalog.js';

export {
  extractPlaceholders,
  parseCatalogJson,
  requiredMessageKeys,
  validateCatalogSet,
  MESSAGE_LOCALES,
  type CatalogSet,
  type MessageCatalog,
  type MessageLocale,
};

const zhCatalog: MessageCatalog = zhCNJson;
const enCatalog: MessageCatalog = enJson;

/** Bundled message catalogs. They are data only; loading never reads the file system. */
export const CATALOGS: CatalogSet = Object.freeze({
  'zh-CN': zhCatalog,
  en: enCatalog,
});

export function resolveLocale(locale: string | null | undefined): MessageLocale {
  return locale === 'zh-CN' ? 'zh-CN' : 'en';
}

export type MessageParams = Readonly<Record<string, string | number | boolean | null | undefined>>;

/**
 * Looks up a message in the requested locale (falling back to en when the
 * locale or key is unknown) and substitutes only `{parameter}` slots. Values
 * supplied by the caller — including user-provided titles or file names — are
 * inserted verbatim and never translated.
 */
export function translate(
  locale: string | null | undefined,
  key: string,
  params: MessageParams = {},
): string {
  const resolved = resolveLocale(locale);
  const catalog = CATALOGS[resolved];
  const template = Object.hasOwn(catalog, key) ? catalog[key] : CATALOGS.en[key];
  if (template === undefined) return key;
  return template.replace(/\{([A-Za-z][A-Za-z0-9_]*)\}/g, (match: string, name: string) => {
    if (!Object.hasOwn(params, name)) return match;
    const value = params[name];
    return value === null || value === undefined ? '' : String(value);
  });
}

export function translateError(
  locale: string | null | undefined,
  error: { readonly code: ErrorCode; readonly params: Readonly<Record<string, unknown>> },
): string {
  return translate(locale, `error.${error.code}`, error.params as MessageParams);
}

export function translateCapabilityStatus(
  locale: string | null | undefined,
  status: CapabilityStatus,
): string {
  return translate(locale, `capability.status.${status}`);
}

export function translateCapabilityName(
  locale: string | null | undefined,
  key: CapabilityKey,
): string {
  return translate(locale, `capability.name.${key}`);
}
