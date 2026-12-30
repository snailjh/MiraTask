// How sure the AI was of how it read each question (server/help.ts), against whether it was right: for each band of
// how sure, how many questions there were and how many of them were right. Where surer is not righter, the number
// says nothing that could be learned by.

const BANDS = [[0.95, '0.95 이상'], [0.8, '0.80~0.95'], [0.5, '0.50~0.80'], [0, '0.50 미만']];

/** The questions in each band of how sure, by `sureOf`, and how many of them were right, by `rightOf`. */
export function bandsOf(rows, sureOf, rightOf) {
  const bands = BANDS.map(([from, name], i) => {
    const to = i ? BANDS[i - 1][0] : Infinity;
    const of = rows.filter((r) => { const s = sureOf(r); return typeof s === 'number' && s >= from && s < to; });
    return { name, n: of.length, right: of.filter(rightOf).length };
  });
  const unsaid = rows.filter((r) => typeof sureOf(r) !== 'number');
  return [...bands, { name: '수치 없음', n: unsaid.length, right: unsaid.filter(rightOf).length }].filter((b) => b.n);
}

export const bandsTable = (title, bands) => [
  `| ${title} | 질문 | 맞음 | 맞은 비율 |`, '|---|---|---|---|',
  ...bands.map((b) => `| ${b.name} | ${b.n} | ${b.right} | ${Math.round((100 * b.right) / b.n)}% |`),
].join('\n');

/**
 * What the AI wrote, reading each question, as the server logs it with HELP_READ_LOG: kept for the question asked
 * last, and not printed.
 */
export function readingsHeard() {
  process.env.HELP_READ_LOG = '1';
  const info = console.info;
  const heard = { last: null, near: null, ledger: null };
  console.info = (...args) => {
    if (args[0] === '도움말 장부') { try { heard.ledger = JSON.parse(args[1]); } catch { heard.ledger = null; } return; }
    if (args[0] === '도움말 뜻') { try { heard.near = JSON.parse(args[1]); } catch { heard.near = null; } return; }
    if (args[0] === '도움말 해석') { try { heard.last = JSON.parse(args[1]).text; } catch { heard.last = null; } return; }
    if (args[0] === '도움말 해석 실패') { heard.last = null; try { heard.failed = JSON.parse(args[1]).error; } catch { heard.failed = String(args[1]); } return; }
    info(...args);
  };
  return heard;
}

/** What the AI read of whether the manual does what is asked: 있음, 비슷한 것만 or 없음, as it wrote it. */
export const hasOf = (reading) => /"has"\s*:\s*"([^"]*)"/.exec(reading ?? '')?.[1] ?? null;
