import { getLanguage } from '../i18n.ts';
// Charts drawn from the JSON in a ```chart block, ported from LiveNote (chart-data.js, charts.js).
// Only data is accepted: no scripts, HTML or outside addresses.

interface Chart {
  type: 'bar' | 'line' | 'pie';
  title: string;
  unit: string;
  labels: string[];
  datasets: { label: string; data: number[] }[];
}

const isText = (v: unknown, max: number) => typeof v === 'string' && v.length <= max;
const isOptionalText = (v: unknown, max: number) => v === undefined || isText(v, max);

export function parseChart(source: string): Chart | null {
  if (source.length > 60_000) return null;
  let value: any;
  try {
    value = JSON.parse(source);
  } catch {
    return null;
  }
  if (!['bar', 'line', 'pie'].includes(value?.type)) return null;
  const { type, title, unit, labels, datasets } = value;
  if (!isOptionalText(title, 200) || !isOptionalText(unit, 30)) return null;
  if (!Array.isArray(labels) || !labels.length || labels.length > 24 || !labels.every((l) => isText(l, 80) && l.trim())) return null;
  if (!Array.isArray(datasets) || !datasets.length || datasets.length > 6) return null;
  const isNumber = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 1e12;
  if (!datasets.every((s) => isOptionalText(s?.label, 80) && Array.isArray(s?.data) && s.data.length === labels.length && s.data.every(isNumber))) return null;
  if (type === 'pie') {
    const data: number[] = datasets[0].data;
    if (datasets.length !== 1 || data.some((n) => n < 0) || !data.some((n) => n > 0)) return null;
  }
  return { type, title: title ?? '', unit: unit ?? '', labels, datasets: datasets.map((s) => ({ label: s.label ?? '', data: s.data })) };
}

export const numbersIn = (text: string) => (text.replace(/(\d),(?=\d{3})/g, '$1').match(/\d+(?:\.\d+)?/g) ?? []).map(Number);

/** Whether someone asked for made-up numbers. */
const wantsSample = (text: string) => /샘플|예시|예제|가상|임의|sample|example|dummy/i.test(text);

/** True when there is nothing to draw: models then tend to make numbers up. */
export const hasNoNumbers = (source: string) => !wantsSample(source) && !numbersIn(source).length;

/** The numbers in a chart that its source never mentions. */
export function unknownNumbers(chart: string, source: string): number[] {
  if (wantsSample(source)) return [];
  const known = new Set(numbersIn(source));
  const used = parseChart(chart)?.datasets.flatMap((s) => s.data) ?? [];
  return [...new Set(used.filter((n) => !known.has(Math.abs(n))))];
}

/** An axis that includes 0, with round steps. */
export function chartScale(values: number[]) {
  let min = Math.min(0, ...values);
  let max = Math.max(0, ...values);
  if (min === max) max = min + 1;
  const rough = (max - min) / 4;
  const magnitude = Math.max(1e-300, 10 ** Math.floor(Math.log10(rough)));
  const step = ([1, 2, 2.5, 5].find((n) => n >= rough / magnitude) ?? 10) * magnitude;
  min = Math.floor(min / step) * step;
  max = Math.ceil(max / step) * step;
  const ticks = Array.from({ length: Math.round((max - min) / step) + 1 }, (_, i) => Number((min + step * i).toPrecision(12)));
  return { min, max, ticks };
}

const COLORS = ['var(--accent)', 'var(--c-teal)', 'var(--c-orange)', 'var(--c-purple)', 'var(--c-pink)', 'var(--c-green)', 'var(--c-yellow)', 'var(--c-red)'];
const TYPE_NAMES = { bar: '막대그래프', line: '꺾은선그래프', pie: '원형 차트' };

const html = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = '') =>
  Object.assign(document.createElement(tag), { className, textContent: text }) as HTMLElementTagNameMap[K];

function svg(tag: string, attrs: Record<string, string | number> = {}, text?: string) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value));
  if (text !== undefined) el.textContent = text;
  return el;
}

const number = (n: number) => new Intl.NumberFormat(getLanguage(), { maximumSignificantDigits: 15 }).format(n);
const shortNumber = (n: number) =>
  Math.abs(n) >= 1e6 ? new Intl.NumberFormat(getLanguage(), { notation: 'compact', maximumSignificantDigits: 3 }).format(n) : number(n);

/** Draws a chart that follows the width of its container, or returns null when the JSON is not a chart. */
export function renderChart(source: string): HTMLElement | null {
  const chart = parseChart(source);
  if (!chart) return null;
  const box = html('figure', 'chart-box');
  const heading = html('figcaption', 'chart-heading');
  heading.append(html('strong', '', chart.title || '차트'), html('span', 'chart-type', [TYPE_NAMES[chart.type], chart.unit].filter(Boolean).join(' · ')));
  const picture = svg('svg', { class: 'chart-svg', role: 'img', 'aria-label': chart.title || '차트' });
  const legend = html('ul', 'chart-legend');
  box.append(heading, picture, legend, dataTable(chart));

  let drawn = 0;
  // The observer goes away together with the element.
  new ResizeObserver(([entry]) => {
    const width = Math.round(entry.contentRect.width);
    if (width > 0 && width !== drawn) draw(chart, picture, legend, (drawn = width));
  }).observe(picture);
  return box;
}

const withUnit = (chart: Chart, n: number) => `${number(n)}${chart.unit ? ` ${chart.unit}` : ''}`;
const seriesName = (s: { label: string }, i: number) => s.label || `값 ${i + 1}`;

function draw(chart: Chart, picture: Element, legend: Element, width: number) {
  const W = Math.max(240, width);
  picture.replaceChildren();
  legend.replaceChildren();
  const add = (tag: string, attrs: Record<string, string | number>, tip?: string) => {
    const el = svg(tag, attrs);
    if (tip) el.append(svg('title', {}, tip));
    picture.append(el);
  };
  const write = (attrs: Record<string, string | number>, text: string) => picture.append(svg('text', attrs, text));
  const addLegend = (text: string, color: string) => {
    const item = html('li', '', text);
    const swatch = html('span', 'chart-swatch');
    swatch.style.background = color;
    item.prepend(swatch);
    legend.append(item);
  };

  if (chart.type === 'pie') {
    const radius = Math.min(130, W * 0.4);
    const cx = W / 2;
    const cy = radius + 12;
    picture.setAttribute('viewBox', `0 0 ${W} ${radius * 2 + 24}`);
    const values = chart.datasets[0].data;
    const total = values.reduce((sum, n) => sum + n, 0);
    let angle = -Math.PI / 2;
    const at = (a: number, r = radius) => `${cx + r * Math.cos(a)},${cy + r * Math.sin(a)}`;
    values.forEach((value, i) => {
      const color = COLORS[i % COLORS.length];
      const span = (value / total) * Math.PI * 2;
      const tip = `${chart.labels[i]}: ${withUnit(chart, value)} (${((value / total) * 100).toFixed(1)}%)`;
      if (value === total) add('circle', { cx, cy, r: radius, fill: color, class: 'chart-slice' }, tip);
      else if (value > 0) {
        const d = `M${cx},${cy} L${at(angle)} A${radius},${radius} 0 ${span > Math.PI ? 1 : 0} 1 ${at(angle + span)} Z`;
        add('path', { d, fill: color, class: 'chart-slice' }, tip);
      }
      if (value / total >= 0.06) {
        const [x, y] = at(angle + span / 2, radius * 0.67).split(',').map(Number);
        write({ x, y: y + 5, 'text-anchor': 'middle', class: 'chart-percent' }, `${Math.round((value / total) * 100)}%`);
      }
      angle += span;
      addLegend(`${chart.labels[i]} · ${withUnit(chart, value)}`, color);
    });
    return;
  }

  const { min, max, ticks } = chartScale(chart.datasets.flatMap((s) => s.data));
  const axis = Math.max(...ticks.map((t) => shortNumber(t).length)) * 8 + 16;
  const [left, right, top, bottom] = [axis, W - 12, 22, 252];
  picture.setAttribute('viewBox', `0 0 ${W} 284`);
  const y = (value: number) => bottom - ((value - min) / (max - min)) * (bottom - top);
  for (const tick of ticks) {
    add('line', { x1: left, x2: right, y1: y(tick), y2: y(tick), class: tick === 0 ? 'chart-axis' : 'chart-grid' });
    write({ x: left - 8, y: y(tick) + 4, 'text-anchor': 'end', class: 'chart-axis-label' }, shortNumber(tick));
  }
  const slot = (right - left) / chart.labels.length;
  const x = (i: number) => left + slot * (i + 0.5);
  const stride = Math.ceil(66 / Math.max(slot, 1)); // skips labels that would overlap
  chart.labels.forEach((label, i) => {
    if (slot < 66 && i % stride) return;
    const text = svg('text', { x: x(i), y: bottom + 22, 'text-anchor': 'middle', class: 'chart-axis-label' }, label.length > 9 ? `${label.slice(0, 8)}…` : label);
    text.append(svg('title', {}, label));
    picture.append(text);
  });
  const showValues = chart.datasets.length === 1 && chart.labels.length <= 8;
  chart.datasets.forEach((series, si) => {
    const color = COLORS[si % COLORS.length];
    const name = seriesName(series, si);
    if (chart.type === 'line') {
      add('polyline', { points: series.data.map((v, i) => `${x(i)},${y(v)}`).join(' '), fill: 'none', stroke: color, 'stroke-width': 2.5, 'stroke-linejoin': 'round' });
    }
    series.data.forEach((value, i) => {
      const tip = `${chart.labels[i]} · ${name}: ${withUnit(chart, value)}`;
      if (chart.type === 'bar') {
        const bar = Math.min(56, (slot * 0.7) / chart.datasets.length);
        const start = x(i) - (bar * chart.datasets.length) / 2 + si * bar;
        add('rect', { x: start + 1, y: Math.min(y(0), y(value)), width: Math.max(1, bar - 2), height: Math.abs(y(0) - y(value)), rx: 3, fill: color, class: 'chart-bar' }, tip);
      } else {
        add('circle', { cx: x(i), cy: y(value), r: 4.5, fill: color, class: 'chart-point' }, tip);
      }
      if (showValues) write({ x: x(i), y: y(value) + (value < 0 ? 18 : -9), 'text-anchor': 'middle', class: 'chart-value' }, shortNumber(value));
    });
    if (chart.datasets.length > 1 || series.label) addLegend(name, color);
  });
}

function dataTable(chart: Chart) {
  const details = html('details', 'chart-data');
  const table = html('table');
  const header = table.createTHead().insertRow();
  for (const name of ['항목', ...chart.datasets.map(seriesName)]) header.append(html('th', '', name));
  const rows = table.createTBody();
  chart.labels.forEach((label, i) => {
    const row = rows.insertRow();
    row.append(html('th', '', label));
    for (const series of chart.datasets) row.insertCell().textContent = withUnit(chart, series.data[i]);
  });
  details.append(html('summary', '', '데이터 보기'), table);
  return details;
}
