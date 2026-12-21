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

async function convertBlobToPng(blob: Blob): Promise<Blob> {
  if (blob.type === 'image/png') return blob;
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return blob;
    ctx.drawImage(bitmap, 0, 0);
    return await new Promise<Blob>((resolve) => {
      canvas.toBlob((out) => resolve(out ?? blob), 'image/png');
    });
  } finally {
    bitmap.close();
  }
}

/**
 * Copies a rendered image blob (PNG/WebP/JPEG) to the OS clipboard as PNG
 * preserving alpha transparency.
 */
export async function copyImageBlobToClipboard(blob: Blob): Promise<boolean> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.clipboard?.write ||
    typeof ClipboardItem === 'undefined'
  ) {
    return false;
  }
  try {
    const pngBlob = await convertBlobToPng(blob);
    await navigator.clipboard.write([
      new ClipboardItem({ 'image/png': pngBlob }),
    ]);
    return true;
  } catch {
    return false;
  }
}
