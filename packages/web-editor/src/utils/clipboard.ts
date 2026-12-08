/**
 * Copies text to the clipboard safely in both Electron Desktop (via native
 * IPC `clipboard.writeText`) and standard web browsers (`navigator.clipboard`).
 * Never throws or produces unhandled promise rejections.
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof window !== 'undefined' && window.uistudioDesktop?.writeClipboard) {
    try {
      return await window.uistudioDesktop.writeClipboard(text);
    } catch {
      // Fall through to Web Clipboard API
    }
  }

  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }

  return false;
}
