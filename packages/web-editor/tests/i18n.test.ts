import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_LOCALE,
  detectLocaleFromAcceptLanguage,
  interpolateMessage,
  isSupportedLocale,
  normalizeLocale,
  SUPPORTED_LOCALES,
  type SupportedLocale,
} from '@unity-ui-studio/schema';
import {
  getLocale,
  setLocale,
  t,
  useI18nStore,
  WEB_TRANSLATIONS,
} from '../src/i18n';
import { DESKTOP_TRANSLATIONS } from '../../desktop/src/i18n';

function extractPlaceholders(template: string): string[] {
  const matches = template.match(/\{([a-zA-Z0-9_]+)\}/g) ?? [];
  return Array.from(new Set(matches)).sort();
}

function assertCatalogParity(
  name: string,
  catalog: Record<SupportedLocale, Record<string, string>>
) {
  const enKeys = Object.keys(catalog.en).sort();
  expect(enKeys.length, `${name} should have keys`).toBeGreaterThan(0);

  for (const locale of SUPPORTED_LOCALES) {
    const dict = catalog[locale];
    const keys = Object.keys(dict).sort();
    expect(keys, `${name} [${locale}] keys must match en`).toEqual(enKeys);

    for (const key of enKeys) {
      const value = dict[key];
      expect(
        typeof value === 'string' && value.trim().length > 0,
        `${name} [${locale}].${key} must be non-empty`
      ).toBe(true);

      const enPlaceholders = extractPlaceholders(catalog.en[key]);
      const locPlaceholders = extractPlaceholders(value);
      expect(
        locPlaceholders,
        `${name} [${locale}].${key} placeholders must match en`
      ).toEqual(enPlaceholders);
    }
  }
}

describe('Localization (en, pt, es)', () => {
  afterEach(() => {
    setLocale('en');
  });

  it('normalizes browser/OS locale tags and Accept-Language headers accurately', () => {
    expect(DEFAULT_LOCALE).toBe('en');
    expect(isSupportedLocale('en')).toBe(true);
    expect(isSupportedLocale('pt')).toBe(true);
    expect(isSupportedLocale('es')).toBe(true);
    expect(isSupportedLocale('fr')).toBe(false);

    expect(normalizeLocale('pt-BR')).toBe('pt');
    expect(normalizeLocale('pt_PT')).toBe('pt');
    expect(normalizeLocale('es-419')).toBe('es');
    expect(normalizeLocale('es-ES')).toBe('es');
    expect(normalizeLocale('en-US')).toBe('en');
    expect(normalizeLocale('ja-JP')).toBe('en');
    expect(normalizeLocale(undefined)).toBe('en');

    expect(detectLocaleFromAcceptLanguage('pt-BR,pt;q=0.9,en-US;q=0.8')).toBe('pt');
    expect(detectLocaleFromAcceptLanguage('fr-FR,es-MX;q=0.9,en;q=0.5')).toBe('es');
    expect(detectLocaleFromAcceptLanguage('de-DE,fr;q=0.8')).toBe('en');
    expect(detectLocaleFromAcceptLanguage(undefined)).toBe('en');
  });

  it('interpolates named template parameters cleanly', () => {
    expect(
      interpolateMessage('Exported {filename} ({count})', {
        filename: 'hud.zip',
        count: 3,
      })
    ).toBe('Exported hud.zip (3)');
    expect(interpolateMessage('Hello {missing}', {})).toBe('Hello {missing}');
  });

  it('maintains 100% key and placeholder parity across en, pt, es in web-editor', () => {
    assertCatalogParity('WEB_TRANSLATIONS', WEB_TRANSLATIONS);
  });

  it('maintains 100% key and placeholder parity across en, pt, es in desktop', () => {
    assertCatalogParity('DESKTOP_TRANSLATIONS', DESKTOP_TRANSLATIONS);
  });

  it('switches locale reactively via useI18nStore and formats localized messages', () => {
    expect(getLocale()).toBe('en');
    expect(t('toast.projectSaved')).toBe('Project saved');

    setLocale('pt');
    expect(useI18nStore.getState().locale).toBe('pt');
    expect(t('toast.projectSaved')).toBe('Projeto salvo');
    expect(t('toast.createdProject', { name: 'Lobby' })).toBe(
      'Projeto "Lobby" criado'
    );

    setLocale('es');
    expect(useI18nStore.getState().locale).toBe('es');
    expect(t('toast.projectSaved')).toBe('Proyecto guardado');
    expect(t('toast.createdProject', { name: 'Lobby' })).toBe(
      'Proyecto "Lobby" creado'
    );
  });
});
