import type { SupportedLocale } from '@unity-ui-studio/schema';

export interface UIStudioDesktopBridge {
  isDesktop: boolean;
  platform: string;
  pickFolder: (defaultPath?: string, title?: string) => Promise<string | null>;
  setLocale?: (locale: SupportedLocale) => Promise<void>;
  writeClipboard?: (text: string) => Promise<boolean>;
}

declare global {
  interface Window {
    uistudioDesktop?: UIStudioDesktopBridge;
    __uistudioI18n?: {
      setLocale: (locale: SupportedLocale) => void;
    };
  }
}

export {};
