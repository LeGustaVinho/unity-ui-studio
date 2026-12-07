import { create } from 'zustand';
import {
  DEFAULT_LOCALE,
  interpolateMessage,
  isSupportedLocale,
  LOCALE_METADATA,
  normalizeLocale,
  SUPPORTED_LOCALES,
  type SupportedLocale,
  type TranslationParams,
} from '@unity-ui-studio/schema';
import { en, type TranslationKey } from './locales/en';
import { pt } from './locales/pt';
import { es } from './locales/es';

export type { SupportedLocale, TranslationKey, TranslationParams };
export { LOCALE_METADATA, SUPPORTED_LOCALES };

export const LOCALE_STORAGE_KEY = 'uistudio_locale';

export const WEB_TRANSLATIONS: Record<
  SupportedLocale,
  Record<TranslationKey, string>
> = {
  en,
  pt,
  es,
};

/**
 * Resolves the initial UI locale:
 * 1) Persisted user preference in localStorage (`uistudio_locale`)
 * 2) Browser/OS navigator language (`pt*` -> `pt`, `es*` -> `es`, else `en`)
 * 3) Safe fallback `'en'` in headless / Node test environments
 */
export function resolveInitialLocale(): SupportedLocale {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const stored = window.localStorage.getItem(LOCALE_STORAGE_KEY);
      if (isSupportedLocale(stored)) {
        return stored;
      }
    }
  } catch {
    // ignore storage errors
  }

  try {
    if (typeof window !== 'undefined' && typeof navigator !== 'undefined') {
      const candidates =
        Array.isArray(navigator.languages) && navigator.languages.length > 0
          ? navigator.languages
          : [navigator.language];
      for (const lang of candidates) {
        if (typeof lang === 'string' && lang.trim().length > 0) {
          return normalizeLocale(lang);
        }
      }
    }
  } catch {
    // ignore navigator errors
  }

  return DEFAULT_LOCALE;
}

export function translate(
  locale: SupportedLocale,
  key: TranslationKey,
  params?: TranslationParams
): string {
  const dict = WEB_TRANSLATIONS[locale] ?? en;
  const template = dict[key] ?? en[key] ?? key;
  return interpolateMessage(template, params);
}

function syncDocumentAndDesktop(locale: SupportedLocale) {
  if (typeof document !== 'undefined') {
    document.documentElement.lang = LOCALE_METADATA[locale].htmlLang;
    document.title = translate(locale, 'app.documentTitle');
  }
  if (typeof window !== 'undefined' && window.uistudioDesktop?.setLocale) {
    void window.uistudioDesktop.setLocale(locale).catch(() => undefined);
  }
}

interface I18nState {
  locale: SupportedLocale;
  setLocale: (next: SupportedLocale) => void;
}

const initialLocale = resolveInitialLocale();

export const useI18nStore = create<I18nState>((set) => ({
  locale: initialLocale,
  setLocale: (next) => {
    const normalized = normalizeLocale(next);
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(LOCALE_STORAGE_KEY, normalized);
      }
    } catch {
      // ignore storage errors
    }
    syncDocumentAndDesktop(normalized);
    set({ locale: normalized });
  },
}));

export function getLocale(): SupportedLocale {
  return useI18nStore.getState().locale;
}

export function setLocale(next: SupportedLocale): void {
  useI18nStore.getState().setLocale(next);
}

export function t(key: TranslationKey, params?: TranslationParams): string {
  return translate(useI18nStore.getState().locale, key, params);
}

export function syncInitialDocumentLocale(): void {
  syncDocumentAndDesktop(useI18nStore.getState().locale);
}

export function useI18n() {
  const locale = useI18nStore((s) => s.locale);
  const setLocaleFn = useI18nStore((s) => s.setLocale);
  const tFn = (key: TranslationKey, params?: TranslationParams) =>
    translate(locale, key, params);
  return {
    locale,
    setLocale: setLocaleFn,
    t: tFn,
  };
}
