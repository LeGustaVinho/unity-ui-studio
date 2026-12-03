export interface UIStudioDesktopBridge {
  isDesktop: boolean;
  platform: string;
  pickFolder: (defaultPath?: string) => Promise<string | null>;
}

declare global {
  interface Window {
    uistudioDesktop?: UIStudioDesktopBridge;
  }
}

export {};
