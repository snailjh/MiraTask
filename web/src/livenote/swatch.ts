/** A color code written alone in a table cell, such as `#D7DF20` or `#FFF`, paints the cell with that color. */
const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

/** The color a cell's text names, as `#rrggbb`, or null. */
export function hexColor(text: string): string | null {
  const m = HEX.exec(text.trim());
  if (!m) return null;
  const hex = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1];
  return `#${hex.toLowerCase()}`;
}

/** Dark letters on a light color, white ones on a dark color. */
export function inkOn(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  const light = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  // Where black and white letters read equally well.
  return light > 0.179 ? '#1d2125' : '#ffffff';
}

/** The style that paints a cell with the color it names, or null. */
export function swatchStyle(text: string): string | null {
  const hex = hexColor(text);
  return hex && `background-color: ${hex}; color: ${inkOn(hex)};`;
}
