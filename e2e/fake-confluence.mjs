// A Confluence Server that answers the REST API that the bookmarklet reads, at http://127.0.0.1:4671/confluence, for
// e2e/tests/confluence.mjs. Logged in is who has the cookie JSESSIONID=ok. Space DEV has 55 pages, more than a part of
// 50: 운영 가이드 at the top with 설치 and 백업 under it, and 백업 has 복원 under it; the others are at the top.
import { createServer } from 'node:http';
import { deflateSync } from 'node:zlib';

const PORT = 4671, BASE = '/confluence', PAGES = 55;
const bytesOf = (seed, size) => Buffer.from(Array.from({ length: size }, (_, i) => (i * 31 + seed * 7 + (i >> 8)) & 0xff));
const crc = (buf) => { let c = -1; for (const b of buf) { c ^= b; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; } return (c ^ -1) >>> 0; };
const chunk = (type, data) => { const head = Buffer.alloc(8); head.writeUInt32BE(data.length); head.write(type, 4); const tail = Buffer.alloc(4); tail.writeUInt32BE(crc(Buffer.concat([head.subarray(4), data]))); return Buffer.concat([head, data, tail]); };
const png = (() => {
  const [w, h] = [200, 100];
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const rows = Buffer.concat(Array.from({ length: h }, () => Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w }, () => [22, 163, 74]).flat())])));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
})();

/** Page 1001 is the home; 1002 and 1003 are under it, 1004 under 1003. The rest, 1005 on, are at the top. */
const ids = Array.from({ length: PAGES }, (_, i) => String(1001 + i));
const parentOf = { 1002: '1001', 1003: '1001', 1004: '1003' };
const titles = { 1001: '운영 가이드', 1002: '설치', 1003: '백업', 1004: '복원' };
const titleOf = (id) => titles[id] ?? `노트 ${id}`;
const ancestorsOf = (id) => (parentOf[id] ? [...ancestorsOf(parentOf[id]), { id: parentOf[id], title: titleOf(parentOf[id]) }] : []);
/** In the order Confluence shows them, which is not by title: 백업 before 설치. */
const childrenOf = (id) => ids.filter((x) => parentOf[x] === id).sort((a, b) => (a === '1003' ? -1 : b === '1003' ? 1 : 0));
const files = { 2001: { page: '1003', name: '구성도.png', size: png.length, type: 'image/png' }, 2002: { page: '1003', name: '체크리스트.txt', size: 2000, type: 'text/plain' },
  // Confluence says it is bigger than it is, as a broken attachment of a real space did.
  2003: { page: '1002', name: '깨진.pdf', size: 9999, type: 'application/pdf' } };
const people = { kim: { type: 'known', username: 'kim', displayName: '김서연' }, park: { type: 'known', username: 'park', displayName: '박민수' } };
const bodyOf = (id) => {
  if (id === '1001') return `<h1>개요</h1><p>운영 문서 모음입니다. <a href="${BASE}/display/DEV/%EB%B0%B1%EC%97%85" data-linked-resource-id="1003" data-linked-resource-type="page">백업</a> 먼저 보세요.</p><div class="toc-macro"><ul><li><a href="#개요">개요</a></li></ul></div><h2>바깥</h2><p><a href="https://example.com/docs">공식 문서</a>, <a href="${BASE}/pages/viewpage.action?pageId=9999">다른 스페이스</a></p><script>alert(1)</script>`;
  if (id === '1003') return `<h1>절차</h1><ol><li>관리 → 백업</li><li>파일 복사</li></ol><div class="confluence-information-macro confluence-information-macro-warning"><span class="aui-icon aui-icon-small aui-iconfont-error confluence-information-macro-icon"></span><div class="confluence-information-macro-body"><p>복원 시험은 매월 합니다.</p></div></div><p><span class="confluence-embedded-file-wrapper"><img class="confluence-embedded-image" src="${BASE}/download/attachments/1003/%EA%B5%AC%EC%84%B1%EB%8F%84.png?version=1&amp;api=v2" data-image-src="${BASE}/download/attachments/1003/%EA%B5%AC%EC%84%B1%EB%8F%84.png?version=1&amp;api=v2" data-linked-resource-id="2001" data-linked-resource-type="attachment" alt=""></span> <img class="emoticon emoticon-smile" src="${BASE}/images/icons/emoticons/smile.svg" alt="(smile)"></p><ul class="inline-task-list"><li class="checked">외장 디스크 연결</li><li>복사 확인</li></ul><p>담당 <a class="confluence-userlink user-mention" href="${BASE}/display/~kim">김서연</a></p><pre class="syntaxhighlighter-pre">npm run backup</pre><p><a href="${BASE}/pages/viewpage.action?pageId=1004">복원</a></p>`;
  // A diagram that a macro draws, which is none of the attachments, and a picture from elsewhere.
  if (id === '1002') return `<p>설치 후 <a href="${BASE}/display/DEV/%EB%B3%B5%EC%9B%90">복원 문서</a>도 보세요.</p><p><img class="drawio-image" src="${BASE}/plugins/servlet/diagram/1002/%EC%84%A4%EC%B9%98%EB%8F%84.png"></p><p><img src="https://example.com/outside.png"></p>`;
  return `<p>${titleOf(id)} 본문</p>`;
};
const page = (id) => ({
  id, type: 'page', status: 'current', title: titleOf(id),
  space: { key: 'DEV', name: '개발' },
  ancestors: ancestorsOf(id),
  history: { createdBy: id === '1003' ? people.kim : people.park, createdDate: '2026-03-02T09:00:00.000+09:00' },
  version: { number: 3, when: id === '1003' ? '2026-11-20T15:30:00.000+09:00' : '2026-05-01T10:00:00.000+09:00', by: people.kim },
  body: { export_view: { value: bodyOf(id), representation: 'export_view' }, view: { value: '<p>보기용</p>', representation: 'view' } },
});
const commentsOf = (id) => (id === '1003'
  ? [
      { id: '3002', type: 'comment', history: { createdBy: people.kim, createdDate: '2026-11-21T10:00:00.000+09:00' }, ancestors: [{ id: '3001' }], body: { view: { value: '<p>네, 매월 첫 주입니다.</p>' } }, extensions: { location: 'footer' } },
      { id: '3001', type: 'comment', history: { createdBy: people.park, createdDate: '2026-11-20T16:00:00.000+09:00' }, ancestors: [], body: { view: { value: '<p>복원 시험은 <b>언제</b> 하나요?</p>' } }, extensions: { location: 'footer' } },
      { id: '3003', type: 'comment', history: { createdBy: people.park, createdDate: '2026-11-22T09:00:00.000+09:00' }, ancestors: [], body: { view: { value: '<p>경로를 적어 주세요.</p>' } }, extensions: { location: 'inline', inlineProperties: { originalSelection: '파일 복사' } } },
    ]
  : []);

createServer((req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const json = (status, data) => { res.writeHead(status, { 'content-type': 'application/json;charset=UTF-8' }); res.end(JSON.stringify(data)); };
  const p = url.pathname;
  if (p.startsWith(`${BASE}/display/`) || p.startsWith(`${BASE}/pages/`)) {
    res.writeHead(200, { 'content-type': 'text/html;charset=UTF-8' });
    return res.end(`<!doctype html><html><head><meta charset="utf-8"><meta name="ajs-context-path" content="${BASE}"><meta name="ajs-space-key" content="DEV"><meta name="confluence-base-url" content="http://127.0.0.1:${PORT}${BASE}"><title>Confluence</title></head><body id="com-atlassian-confluence"><h1>운영 가이드</h1></body></html>`);
  }
  if (!/JSESSIONID=ok/.test(req.headers.cookie ?? '')) return json(401, { message: '로그인이 필요합니다.' });
  if (p === `${BASE}/plugins/servlet/diagram/1002/%EC%84%A4%EC%B9%98%EB%8F%84.png`) {
    res.writeHead(200, { 'content-type': 'image/png' });
    return res.end(png);
  }
  const file = p.match(/^\/confluence\/download\/attachments\/(\d+)\/([^/]+)$/);
  if (file) {
    const entry = Object.entries(files).find(([, f]) => f.page === file[1] && f.name === decodeURIComponent(file[2]));
    if (!entry) return json(404, {});
    res.writeHead(200, { 'content-type': entry[1].type });
    return res.end(entry[0] === '2001' ? png : entry[0] === '2003' ? bytesOf(2003, 100) : bytesOf(2002, 2000));
  }
  const api = p.startsWith(`${BASE}/rest/api/`) && p.slice(`${BASE}/rest/api/`.length);
  const start = Number(url.searchParams.get('start') ?? 0), limit = Math.min(Number(url.searchParams.get('limit') ?? 25), 50);
  const list = (all) => {
    const results = all.slice(start, start + limit);
    return json(200, { results, start, limit, size: results.length, _links: start + results.length < all.length ? { next: `/rest/api/${api}?start=${start + limit}` } : {} });
  };
  if (api === 'user/current') return json(200, { type: 'known', username: 'tester', displayName: '시험 계정' });
  if (api === 'space/DEV') return json(200, { key: 'DEV', name: '개발', homepage: { id: '1001', title: '운영 가이드' } });
  if (api === 'content') {
    if (url.searchParams.get('spaceKey') !== 'DEV' || url.searchParams.get('type') !== 'page') return json(400, {});
    return list(ids.map((id) => ({ id, type: 'page', title: titleOf(id) })));
  }
  const one = api && api.match(/^content\/(\d+)(?:\/child\/(page|comment|attachment))?$/);
  if (one && ids.includes(one[1])) {
    const id = one[1];
    if (!one[2]) return json(200, page(id));
    if (one[2] === 'page') return list(childrenOf(id).map((c) => ({ id: c, type: 'page', title: titleOf(c) })));
    if (one[2] === 'comment') return list(commentsOf(id));
    return list(Object.entries(files).filter(([, f]) => f.page === id).map(([aid, f]) => ({
      id: `att${aid}`, type: 'attachment', title: f.name, extensions: { mediaType: f.type, fileSize: f.size }, _links: { download: `/download/attachments/${id}/${encodeURIComponent(f.name)}?version=1&api=v2` },
    })));
  }
  json(404, { message: '없음' });
}).listen(PORT, '127.0.0.1');
