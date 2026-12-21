import { BrowserWindow } from 'electron';
import {
  createChromiumCaptureFactory,
  type ImageExportFormat,
  type RenderCaptureClip,
  type RenderCaptureLease,
  type RenderCapturePage,
  type RenderCaptureSessionFactory,
} from '@unity-ui-studio/bridge-server';

class ElectronCdpCapturePage implements RenderCapturePage {
  constructor(private readonly win: BrowserWindow) {}

  private send<T = Record<string, unknown>>(
    method: string,
    params?: Record<string, unknown>
  ): Promise<T> {
    return this.win.webContents.debugger.sendCommand(method, params) as Promise<T>;
  }

  async setViewport(
    width: number,
    height: number,
    deviceScaleFactor = 1
  ): Promise<void> {
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    await this.send('Emulation.setDeviceMetricsOverride', {
      width: w,
      height: h,
      deviceScaleFactor,
      mobile: false,
    });
  }

  async setTransparentBackground(transparent: boolean): Promise<void> {
    await this.send(
      'Emulation.setDefaultBackgroundColorOverride',
      transparent ? { color: { r: 0, g: 0, b: 0, a: 0 } } : {}
    );
  }

  async navigate(url: string, timeoutMs = 20_000): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        clearTimeout(timer);
        this.win.webContents.removeListener('did-finish-load', onLoad);
        this.win.webContents.removeListener('did-fail-load', onFail);
      };
      const onLoad = () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve();
      };
      const onFail = (
        _ev: Electron.Event,
        errorCode: number,
        errorDescription: string,
        validatedURL: string,
        isMainFrame: boolean
      ) => {
        if (!isMainFrame || errorCode === -3 || settled) return;
        settled = true;
        cleanup();
        reject(
          new Error(
            `Failed to load ${validatedURL || url}: ${errorDescription} (${errorCode})`
          )
        );
      };
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error(`Timed out navigating Electron render window to ${url}`));
      }, timeoutMs);

      this.win.webContents.on('did-finish-load', onLoad);
      this.win.webContents.on('did-fail-load', onFail);
      void this.win.loadURL(url).catch((err) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err instanceof Error ? err : new Error(String(err)));
      });
    });
  }

  async evaluate<T>(expression: string): Promise<T> {
    const res = await this.send<{
      result?: { value?: T; description?: string };
      exceptionDetails?: {
        text?: string;
        exception?: { description?: string };
      };
    }>('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (res.exceptionDetails) {
      throw new Error(
        res.exceptionDetails.exception?.description ||
          res.exceptionDetails.text ||
          'Runtime.evaluate exception'
      );
    }
    return res.result?.value as T;
  }

  async captureScreenshot(
    opts: {
      format?: ImageExportFormat;
      quality?: number;
      clip?: RenderCaptureClip;
    } = {}
  ): Promise<Buffer> {
    const format = opts.format ?? 'png';
    const res = await this.send<{ data: string }>('Page.captureScreenshot', {
      format,
      ...(format !== 'png' && opts.quality !== undefined
        ? { quality: opts.quality }
        : {}),
      ...(opts.clip
        ? {
            clip: {
              x: opts.clip.x,
              y: opts.clip.y,
              width: Math.max(1, opts.clip.width),
              height: Math.max(1, opts.clip.height),
              scale: opts.clip.scale ?? 1,
            },
          }
        : {}),
      fromSurface: true,
    });
    return Buffer.from(res.data, 'base64');
  }
}

export class ElectronRenderPool {
  private win: BrowserWindow | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;
  private readonly idleTtlMs: number;

  constructor(idleTtlMs = 60_000) {
    this.idleTtlMs = idleTtlMs;
  }

  private clearIdleTimer(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private scheduleIdleDispose(): void {
    this.clearIdleTimer();
    this.idleTimer = setTimeout(() => {
      this.destroyWindow();
    }, this.idleTtlMs);
  }

  private destroyWindow(): void {
    this.clearIdleTimer();
    const w = this.win;
    this.win = null;
    if (w && !w.isDestroyed()) {
      try {
        if (w.webContents.debugger.isAttached()) {
          w.webContents.debugger.detach();
        }
      } catch {
        // ignore
      }
      try {
        w.destroy();
      } catch {
        // ignore
      }
    }
  }

  private async ensureWindow(): Promise<BrowserWindow> {
    this.clearIdleTimer();
    if (this.win && !this.win.isDestroyed()) {
      if (!this.win.webContents.debugger.isAttached()) {
        this.win.webContents.debugger.attach('1.3');
      }
      return this.win;
    }

    const win = new BrowserWindow({
      show: false,
      width: 1080,
      height: 1920,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      enableLargerThanScreen: true,
      skipTaskbar: true,
      focusable: false,
      webPreferences: {
        offscreen: true,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false,
      },
    });
    win.webContents.setAudioMuted(true);
    // Keep Electron's OSR frame sink active so Page.captureScreenshot({ fromSurface: true }) never stalls
    win.webContents.on('paint', () => undefined);
    win.webContents.debugger.attach('1.3');
    await win.webContents.debugger.sendCommand('Page.enable');
    await win.webContents.debugger.sendCommand('Runtime.enable');

    win.on('closed', () => {
      if (this.win === win) {
        this.win = null;
      }
    });

    this.win = win;
    return win;
  }

  createFactory(): RenderCaptureSessionFactory {
    const fallbackFactory = createChromiumCaptureFactory();
    return async (): Promise<RenderCaptureLease> => {
      if (this.disposed) {
        return await fallbackFactory();
      }
      try {
        const win = await this.ensureWindow();
        const page = new ElectronCdpCapturePage(win);
        return {
          page,
          release: async () => {
            if (win && !win.isDestroyed()) {
              try {
                await win.loadURL('about:blank');
              } catch {
                // ignore
              }
              this.scheduleIdleDispose();
            }
          },
        };
      } catch (err) {
        console.warn(
          '[desktop] Hidden Electron render window unavailable, falling back to Chromium CDP:',
          err instanceof Error ? err.message : String(err)
        );
        this.destroyWindow();
        return await fallbackFactory();
      }
    };
  }

  dispose(): void {
    this.disposed = true;
    this.destroyWindow();
  }
}
