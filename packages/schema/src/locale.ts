export type SupportedLocale = 'en' | 'pt' | 'es';

export const SUPPORTED_LOCALES: readonly SupportedLocale[] = [
  'en',
  'pt',
  'es',
] as const;

export const DEFAULT_LOCALE: SupportedLocale = 'en';

export const LOCALE_METADATA: Record<
  SupportedLocale,
  { code: SupportedLocale; shortLabel: string; nativeName: string; htmlLang: string }
> = {
  en: {
    code: 'en',
    shortLabel: 'EN',
    nativeName: 'English',
    htmlLang: 'en',
  },
  pt: {
    code: 'pt',
    shortLabel: 'PT',
    nativeName: 'Português (BR)',
    htmlLang: 'pt-BR',
  },
  es: {
    code: 'es',
    shortLabel: 'ES',
    nativeName: 'Español',
    htmlLang: 'es',
  },
};

export function isSupportedLocale(value: unknown): value is SupportedLocale {
  return value === 'en' || value === 'pt' || value === 'es';
}

/**
 * Normalizes any BCP-47 / OS locale tag (e.g. "pt-BR", "pt_PT", "es-MX", "en-US")
 * to one of the app's supported locales, defaulting to English ('en').
 */
export function normalizeLocale(input?: string | null): SupportedLocale {
  if (!input || typeof input !== 'string') return DEFAULT_LOCALE;
  const cleaned = input.trim().toLowerCase().replace(/_/g, '-');
  if (!cleaned) return DEFAULT_LOCALE;
  const primary = cleaned.split('-')[0];
  if (primary === 'pt') return 'pt';
  if (primary === 'es') return 'es';
  if (primary === 'en') return 'en';
  return DEFAULT_LOCALE;
}

/**
 * Parses an HTTP Accept-Language header (e.g. "pt-BR,pt;q=0.9,en;q=0.8")
 * respecting quality weights and returns the best supported locale.
 */
export function detectLocaleFromAcceptLanguage(
  header?: string | null
): SupportedLocale {
  if (!header || typeof header !== 'string') return DEFAULT_LOCALE;
  const candidates = header
    .split(',')
    .map((part, index) => {
      const [rawTag, ...params] = part.trim().split(';');
      const tag = rawTag?.trim().toLowerCase() ?? '';
      let q = 1;
      for (const p of params) {
        const match = /^q\s*=\s*([0-9.]+)$/i.exec(p.trim());
        if (match) {
          const parsed = Number(match[1]);
          if (Number.isFinite(parsed)) q = parsed;
        }
      }
      return { tag, q, index };
    })
    .filter((c) => c.tag.length > 0 && c.q > 0)
    .sort((a, b) => (b.q !== a.q ? b.q - a.q : a.index - b.index));

  for (const c of candidates) {
    const primary = c.tag.replace(/_/g, '-').split('-')[0];
    if (primary === 'pt') return 'pt';
    if (primary === 'es') return 'es';
    if (primary === 'en') return 'en';
  }
  return DEFAULT_LOCALE;
}

export type TranslationParams = Record<string, string | number | undefined | null>;

/**
 * Replaces `{key}` placeholders in a translation template safely.
 */
export function interpolateMessage(
  template: string,
  params?: TranslationParams
): string {
  if (!params) return template;
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key: string) => {
    const val = params[key];
    if (val === undefined || val === null) return match;
    return String(val);
  });
}
