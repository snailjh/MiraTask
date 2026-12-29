/**
 * Puts a table on the clipboard as HTML and as text, as a copy in the page does: from the copy event, which keeps the
 * HTML as written. The Async Clipboard API sanitizes HTML before writing it, and 한글 then takes only the text.
 * It also works without HTTPS, which a server in the office may not have.
 */
export function copyRich(html: string | null, text: string): boolean {
  let isFilled = false;
  const fill = (e: ClipboardEvent) => {
    e.preventDefault();
    e.stopImmediatePropagation();
    if (html !== null) e.clipboardData?.setData('text/html', html);
    e.clipboardData?.setData('text/plain', text);
    isFilled = !!e.clipboardData;
  };
  document.addEventListener('copy', fill, true);
  try {
    return document.execCommand('copy') && isFilled;
  } finally {
    document.removeEventListener('copy', fill, true);
  }
}

/**
 * Puts text on the clipboard: by the clipboard of the browser over HTTPS, and without it, as on a server in the office
 * opened by its address in the network, as a copy in the page does. To be called from a click, before anything waits.
 */
export async function copyText(text: string): Promise<void> {
  if (window.isSecureContext && navigator.clipboard) return navigator.clipboard.writeText(text);
  if (!copyRich(null, text)) throw new Error('The browser did not copy.');
}
