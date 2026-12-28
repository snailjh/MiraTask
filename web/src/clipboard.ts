/**
 * Puts a table on the clipboard as HTML and as text, as a copy in the page does: from the copy event, which keeps the
 * HTML as written. The Async Clipboard API sanitizes HTML before writing it, and 한글 then takes only the text.
 * It also works without HTTPS, which a server in the office may not have.
 */
export function copyRich(html: string, text: string): boolean {
  let isFilled = false;
  const fill = (e: ClipboardEvent) => {
    e.preventDefault();
    e.stopImmediatePropagation();
    e.clipboardData?.setData('text/html', html);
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
