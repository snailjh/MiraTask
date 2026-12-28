// A Jira Server that answers the REST API that the bookmarklet reads, at http://127.0.0.1:4670/jira, for e2e/tests/jiraexport.mjs.
// Logged in is who has the cookie JSESSIONID=ok. Project ABC has 55 issues, more than a page of 50.
import { createServer } from 'node:http';
import { deflateSync } from 'node:zlib';

const PORT = 4670, BASE = '/jira', ISSUES = 55;
/** The same bytes each time, so that the test can know their hash. */
export const bytesOf = (seed, size) => Buffer.from(Array.from({ length: size }, (_, i) => (i * 31 + seed * 7 + (i >> 8)) & 0xff));
/** A real picture, 240 by 120 of one blue, so that a card can show it: then bytes up to the size, which a PNG leaves alone after its end. */
const crc = (buf) => { let c = -1; for (const b of buf) { c ^= b; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; } return (c ^ -1) >>> 0; };
const chunk = (type, data) => { const head = Buffer.alloc(8); head.writeUInt32BE(data.length); head.write(type, 4); const tail = Buffer.alloc(4); tail.writeUInt32BE(crc(Buffer.concat([head.subarray(4), data]))); return Buffer.concat([head, data, tail]); };
const pngOf = (size) => {
  const [w, h] = [240, 120];
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const rows = Buffer.concat(Array.from({ length: h }, () => Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w }, () => [37, 99, 235]).flat())])));
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
  return Buffer.concat([png, bytesOf(103, size - png.length)]);
};
const files = {
  101: { name: '보고서 초안.pdf', size: 1500 },
  102: { name: 'a:b?.txt', size: 3 },
  103: { name: '큰 그림.png', size: 1_500_000 },
};
const attachmentsOf = (n) => (n === 1 ? [101] : n === 2 ? [102, 103] : []).map((id) => ({ id: String(id), filename: files[id].name, size: files[id].size, content: `http://127.0.0.1:${PORT}${BASE}/secure/attachment/${id}/${encodeURIComponent(files[id].name)}` }));
const commentsOf = (n) => (n === 1 ? 60 : n === 3 ? 1 : 0);
const people = {
  seoyeon: { name: 'seoyeon', key: 'seoyeon', displayName: '김서연', emailAddress: 'A@example.com' },
  park: { name: 'park', key: 'park', displayName: '박민수', emailAddress: 'park@corp.example' },
};
const stageOf = (n) => (n % 3 === 0 ? ['완료', 'done'] : n % 3 === 2 ? ['진행 중', 'indeterminate'] : ['할 일', 'new']);
const day = (n) => `2026-09-${String((n % 28) + 1).padStart(2, '0')}`;
const issue = (n) => ({
  key: `ABC-${n}`,
  fields: {
    summary: `시험 이슈 ${n}`,
    description: `본문 ${n}`,
    status: { name: stageOf(n)[0], statusCategory: { key: stageOf(n)[1] } },
    priority: n === 1 ? { name: 'Highest', id: '1' } : n === 2 ? { name: 'Low', id: '4' } : { name: 'Medium', id: '3' },
    issuetype: { name: n === 3 ? '하위 작업' : '작업' },
    reporter: { displayName: '보고자' },
    assignee: n === 1 ? people.seoyeon : n === 2 || n % 5 === 0 ? people.park : null,
    created: `${day(n)}T09:00:00.000+0900`,
    updated: `${day(n)}T18:30:00.000+0900`,
    duedate: n === 1 ? '2026-10-15' : null,
    resolutiondate: n % 3 === 0 ? '2026-10-02T11:00:00.000+0900' : null,
    labels: n === 1 ? ['상담', '긴급'] : [],
    issuelinks: n === 1 ? [{ type: { outward: '막음', inward: '막힘' }, outwardIssue: { key: 'ABC-2', fields: { summary: '시험 이슈 2' } } }] : [],
    customfield_10001: n === 1 ? { value: '본사' } : null,
    attachment: attachmentsOf(n).map((a) => ({ ...a, mimeType: a.filename.endsWith('.png') ? 'image/png' : a.filename.endsWith('.pdf') ? 'application/pdf' : 'text/plain' })),
    ...(n === 3 && { parent: { key: 'ABC-1' } }),
  },
  renderedFields: {
    description: n === 1
      ? `<h1>개요</h1><p>본문 1 <a href="${BASE}/browse/ABC-2">ABC-2</a></p><p><span class="image-wrap"><a href="${BASE}/secure/attachment/103/x.png"><img src="${BASE}/secure/thumbnail/103/_thumb_103.png"></a></span></p><p>첨부 <a href="${BASE}/secure/attachment/101/x.pdf">보고서 초안.pdf<sup><img class="rendericon" src="${BASE}/images/icons/link_attachment_7.gif" alt=""></sup></a> 참고</p><p><img src="${BASE}/secure/attachment/999/y.png" alt="없는 그림.png"></p><table class="confluenceTable"><tbody><tr><th>항목</th><th>값</th></tr><tr><td>가</td><td>1</td></tr></tbody></table><script>alert(1)</script>`
      : `<p>본문 ${n}</p>`,
  },
  names: { summary: 'Summary', customfield_10001: '접수처' },
});

createServer((req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const json = (status, data) => { res.writeHead(status, { 'content-type': 'application/json;charset=UTF-8' }); res.end(JSON.stringify(data)); };
  const p = url.pathname;
  if (p.startsWith(`${BASE}/browse/`)) {
    res.writeHead(200, { 'content-type': 'text/html;charset=UTF-8' });
    return res.end(`<!doctype html><html><head><meta charset="utf-8"><meta name="ajs-context-path" content="${BASE}"><title>Jira</title></head><body><h1>${p.split('/').pop()}</h1></body></html>`);
  }
  if (!/JSESSIONID=ok/.test(req.headers.cookie ?? '')) return json(401, { errorMessages: ['로그인이 필요합니다.'] });
  const m = p.match(/^\/jira\/secure\/attachment\/(\d+)\//);
  if (m && files[m[1]]) {
    res.writeHead(200, { 'content-type': 'application/octet-stream' });
    return res.end(m[1] === '103' ? pngOf(files[103].size) : bytesOf(Number(m[1]), files[m[1]].size));
  }
  const api = p.startsWith(`${BASE}/rest/api/2/`) && p.slice(`${BASE}/rest/api/2/`.length);
  const startAt = Number(url.searchParams.get('startAt') ?? 0), max = Number(url.searchParams.get('maxResults') ?? 50);
  if (api === 'myself') return json(200, { name: 'tester', displayName: '시험 계정' });
  if (api === 'project/ABC') return json(200, { key: 'ABC', name: '사전 협의' });
  if (api === 'field') return json(200, [{ id: 'summary', name: 'Summary' }, { id: 'customfield_10001', name: '접수처' }]);
  if (api === 'search') {
    if (url.searchParams.get('jql') !== 'project = "ABC" ORDER BY key ASC') return json(400, { errorMessages: ['jql'] });
    const keys = Array.from({ length: ISSUES }, (_, i) => i + 1).slice(startAt, startAt + Math.min(max, 50));
    return json(200, { startAt, maxResults: max, total: ISSUES, issues: max === 0 ? [] : keys.map((n) => ({ key: `ABC-${n}` })) });
  }
  const one = api && api.match(/^issue\/ABC-(\d+)(\/comment)?$/);
  if (one && Number(one[1]) >= 1 && Number(one[1]) <= ISSUES) {
    const n = Number(one[1]);
    if (!one[2]) return json(200, issue(n));
    const rendered = url.searchParams.get('expand') === 'renderedBody';
    const all = Array.from({ length: commentsOf(n) }, (_, i) => ({
      id: String(n * 1000 + i), author: { displayName: '작성자' }, body: `댓글 *${i + 1}*`, created: '2026-10-01T10:00:00.000+0900',
      ...(rendered && { renderedBody: `<p>댓글 <b>${i + 1}</b></p>` }),
    }));
    return json(200, { startAt, maxResults: max, total: all.length, comments: all.slice(startAt, startAt + Math.min(max, 50)) });
  }
  json(404, { errorMessages: ['없음'] });
}).listen(PORT, '127.0.0.1');
