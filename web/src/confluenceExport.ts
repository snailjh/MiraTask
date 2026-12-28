/**
 * Runs in a page of Confluence, as a bookmarklet: with the login of that page, it reads one space through Confluence's
 * REST API, its pages with their place in the tree, the comments and the attachments, and saves them as one zip for
 * Mira Task to take in as a board of documents (web/src/confluenceConvert.ts). It only reads. It is made into the text
 * of a link with `toString`, so it uses nothing from outside of it.
 */
export function confluenceExport() {
  const HOST = 'mira-confluence-export';
  if (document.getElementById(HOST)) return;
  const meta = (name: string) => document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`)?.content;
  const contextPath = meta('ajs-context-path');
  const isConfluence = !!document.getElementById('com-atlassian-confluence') || meta('confluence-base-url') !== undefined || meta('ajs-space-key') !== undefined || /confluence/i.test(meta('application-name') ?? '');
  if (contextPath === undefined || !isConfluence) {
    alert('Confluence 화면에서 눌러 주세요. 이 페이지는 Confluence가 아닙니다.');
    return;
  }
  const base = location.origin + contextPath;
  const guess = meta('ajs-space-key') || /\/(?:display|spaces)\/([^/?#]+)/.exec(location.pathname)?.[1] || '';
  const PAGE = 50;
  const TRIAL = 3;

  // ---- What it shows, over the page of Confluence ----
  const host = document.createElement('div');
  host.id = HOST;
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `<style>
    :host { all: initial; position: fixed; z-index: 2147483647; top: 16px; right: 16px; }
    .box { width: 360px; padding: 16px 18px; border: 1px solid #d5d9e0; border-radius: 10px; background: #fff; color: #1d2a3a; font: 13px/1.5 system-ui, sans-serif; box-shadow: 0 8px 28px rgba(15, 30, 60, .18); }
    h1 { margin: 0 0 8px; font-size: 15px; } p { margin: 6px 0; } .muted { color: #5c6b7e; } .error { color: #c4291c; }
    label { display: grid; gap: 4px; margin: 10px 0; font-weight: 600; }
    input { padding: 6px 8px; border: 1px solid #c3c9d2; border-radius: 6px; font: inherit; }
    .row { display: flex; gap: 8px; justify-content: flex-end; margin-top: 12px; }
    button { padding: 6px 12px; border: 1px solid #c3c9d2; border-radius: 6px; background: #fff; font: inherit; cursor: pointer; }
    button.primary { border-color: #0c5fd6; background: #0c5fd6; color: #fff; font-weight: 600; }
    button:disabled { opacity: .5; cursor: default; }
    progress { width: 100%; height: 8px; }
  </style><div class="box" role="dialog" aria-label="Mira Task로 내보내기"></div>`;
  const box = root.querySelector('.box')!;
  document.body.append(host);
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
  let isStopped = false;
  let isRunning = false;
  const onLeave = (e: BeforeUnloadEvent) => e.preventDefault();
  const close = () => {
    isStopped = true;
    removeEventListener('beforeunload', onLeave);
    host.remove();
  };

  const ask = (error = '') => {
    box.innerHTML = `<h1>Mira Task로 내보내기</h1>
      <p class="muted">${esc(base)}의 스페이스 하나를, 지금 로그인한 계정에 보이는 만큼 페이지, 댓글, 첨부까지 읽어 zip 파일 하나로 받습니다. Confluence에는 읽기만 합니다.</p>
      <label>스페이스 키<input name="key" value="${esc(guess)}" placeholder="예: DEV" autocomplete="off" spellcheck="false"></label>
      ${error ? `<p class="error" role="alert">${esc(error)}</p>` : ''}
      <div class="row"><button name="close">닫기</button><button name="trial">시험 (${TRIAL}쪽)</button><button name="all" class="primary">전체 받기</button></div>`;
    const input = box.querySelector('input')!;
    input.focus();
    const start = (limit?: number) => {
      const key = input.value.trim();
      if (!/^~?[\w.-]+$/.test(key)) return ask('스페이스 키를 넣어 주세요. 예: DEV');
      void run(key, limit);
    };
    box.querySelector<HTMLButtonElement>('[name=close]')!.onclick = close;
    box.querySelector<HTMLButtonElement>('[name=trial]')!.onclick = () => start(TRIAL);
    box.querySelector<HTMLButtonElement>('[name=all]')!.onclick = () => start();
    input.onkeydown = (e) => e.key === 'Enter' && start();
  };

  const show = (title: string, lines: string[], done = 0, total = 0) => {
    box.innerHTML = `<h1>${esc(title)}</h1>${total ? `<progress max="${total}" value="${done}"></progress>` : ''}${lines.map((l) => `<p>${l}</p>`).join('')}
      <div class="row"><button name="close">${isRunning ? '멈추기' : '닫기'}</button></div>`;
    box.querySelector<HTMLButtonElement>('[name=close]')!.onclick = close;
  };

  // ---- Confluence ----
  const fetchSame = async (url: string, accept: string) => {
    if (new URL(url, location.href).origin !== location.origin) throw new Error('Confluence가 아닌 주소의 파일이라 받지 않았습니다.');
    const r = await fetch(url, { credentials: 'same-origin', headers: { Accept: accept } });
    if (new URL(r.url).origin !== location.origin) throw new Error('다른 주소로 넘어갔습니다. Confluence에 로그인되어 있는지 확인해 주세요.');
    if (r.status === 401 || r.status === 403) throw new Error(`Confluence가 거절했습니다(${r.status}). 로그인과 스페이스 권한을 확인해 주세요.`);
    if (!r.ok) throw new Error(`Confluence 응답 ${r.status}`);
    return r;
  };
  const get = async (path: string, params: Record<string, string | number> = {}) => {
    const url = new URL(base + '/rest/api/' + path);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
    const r = await fetchSame(url.href, 'application/json');
    if (!(r.headers.get('content-type') ?? '').includes('json')) throw new Error('Confluence가 JSON 대신 다른 화면을 보냈습니다. 로그인되어 있는지 확인해 주세요.');
    return r.json();
  };
  /** All of a list, a part at a time, as far as it goes on. */
  const pages = async (path: string, params: Record<string, string> = {}) => {
    const all: any[] = [];
    for (;;) {
      const data = await get(path, { ...params, start: all.length, limit: PAGE });
      all.push(...data.results);
      // Confluence says where more of the list is; without, that was the last of it.
      if (!data.results.length || !data._links?.next) return all;
      if (all.length > 100_000) throw new Error('목록이 끝나지 않습니다: ' + path);
    }
  };

  // ---- Checksums: SHA-256 by hand where the page is not https, which leaves no crypto.subtle ----
  const K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  const sha256 = async (data: Uint8Array) => {
    if (crypto.subtle) return [...new Uint8Array(await crypto.subtle.digest('SHA-256', data as Uint8Array<ArrayBuffer>))].map((b) => b.toString(16).padStart(2, '0')).join('');
    const H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    const W = new Int32Array(64);
    const rot = (x: number, n: number) => (x >>> n) | (x << (32 - n));
    const block = (b: Uint8Array, o: number) => {
      for (let i = 0; i < 16; i++) W[i] = (b[o + 4 * i] << 24) | (b[o + 4 * i + 1] << 16) | (b[o + 4 * i + 2] << 8) | b[o + 4 * i + 3];
      for (let i = 16; i < 64; i++) {
        const x = W[i - 15], y = W[i - 2];
        W[i] = W[i - 16] + (rot(x, 7) ^ rot(x, 18) ^ (x >>> 3)) + W[i - 7] + (rot(y, 17) ^ rot(y, 19) ^ (y >>> 10));
      }
      let [a, b2, c, d, e, f, g, h] = H;
      for (let i = 0; i < 64; i++) {
        const t1 = (h + (rot(e, 6) ^ rot(e, 11) ^ rot(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + W[i]) | 0;
        const t2 = ((rot(a, 2) ^ rot(a, 13) ^ rot(a, 22)) + ((a & b2) ^ (a & c) ^ (b2 & c))) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b2; b2 = a; a = (t1 + t2) | 0;
      }
      [a, b2, c, d, e, f, g, h].forEach((v, i) => (H[i] = (H[i] + v) | 0));
    };
    const full = data.length - (data.length % 64);
    for (let o = 0; o < full; o += 64) block(data, o);
    const rest = data.length - full;
    const tail = new Uint8Array(rest < 56 ? 64 : 128);
    tail.set(data.subarray(full));
    tail[rest] = 0x80;
    const tv = new DataView(tail.buffer);
    tv.setUint32(tail.length - 8, Math.floor((data.length * 8) / 2 ** 32));
    tv.setUint32(tail.length - 4, (data.length * 8) >>> 0);
    for (let o = 0; o < tail.length; o += 64) block(tail, o);
    return H.map((x) => (x >>> 0).toString(16).padStart(8, '0')).join('');
  };
  const CRC = new Int32Array(256).map((_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c;
  });
  const crc32 = (data: Uint8Array) => {
    let c = -1;
    for (let i = 0; i < data.length; i++) c = CRC[(c ^ data[i]) & 0xff] ^ (c >>> 8);
    return (c ^ -1) >>> 0;
  };

  // ---- The zip: stored, not packed, with UTF-8 names. Up to 4 GB and 65,535 files, as zip has room for without zip64 ----
  const files: { name: Uint8Array; data: Blob; crc: number; size: number }[] = [];
  let bytes = 0;
  const encoder = new TextEncoder();
  const put = (name: string, data: Uint8Array, blob?: Blob) => {
    files.push({ name: encoder.encode(name), data: blob ?? new Blob([data as Uint8Array<ArrayBuffer>]), crc: crc32(data), size: data.length });
    bytes += data.length + 30 + 46 + 2 * name.length * 3;
    if (bytes > 4_000_000_000 || files.length > 65_000) throw new Error('파일이 너무 커서 zip 하나에 담을 수 없습니다.');
  };
  const putJson = (name: string, value: unknown) => put(name, encoder.encode(JSON.stringify(value, null, 2)));
  const zip = () => {
    const now = new Date();
    const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
    const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
    const parts: BlobPart[] = [];
    const central: BlobPart[] = [];
    let offset = 0;
    let centralSize = 0;
    for (const f of files) {
      const local = new DataView(new ArrayBuffer(30));
      [[0, 0x04034b50, 4], [4, 20, 2], [6, 0x0800, 2], [8, 0, 2], [10, time, 2], [12, date, 2], [14, f.crc, 4], [18, f.size, 4], [22, f.size, 4], [26, f.name.length, 2], [28, 0, 2]].forEach(([at, v, n]) =>
        n === 4 ? local.setUint32(at, v, true) : local.setUint16(at, v, true),
      );
      parts.push(local.buffer, f.name as Uint8Array<ArrayBuffer>, f.data);
      const entry = new DataView(new ArrayBuffer(46));
      [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [8, 0x0800, 2], [10, 0, 2], [12, time, 2], [14, date, 2], [16, f.crc, 4], [20, f.size, 4], [24, f.size, 4], [28, f.name.length, 2], [30, 0, 2], [32, 0, 2], [34, 0, 2], [36, 0, 2], [38, 0, 4], [42, offset, 4]].forEach(([at, v, n]) =>
        n === 4 ? entry.setUint32(at, v, true) : entry.setUint16(at, v, true),
      );
      central.push(entry.buffer, f.name as Uint8Array<ArrayBuffer>);
      offset += 30 + f.name.length + f.size;
      centralSize += 46 + f.name.length;
    }
    const end = new DataView(new ArrayBuffer(22));
    [[0, 0x06054b50, 4], [4, 0, 2], [6, 0, 2], [8, files.length, 2], [10, files.length, 2], [12, centralSize, 4], [16, offset, 4], [20, 0, 2]].forEach(([at, v, n]) =>
      n === 4 ? end.setUint32(at, v, true) : end.setUint16(at, v, true),
    );
    return new Blob([...parts, ...central, end.buffer], { type: 'application/zip' });
  };

  const size = (n: number) => (n < 1024 * 1024 ? `${Math.ceil(n / 1024)}KB` : `${(n / 1024 / 1024).toFixed(1)}MB`);

  const run = async (key: string, limit?: number) => {
    isRunning = true;
    isStopped = false;
    addEventListener('beforeunload', onLeave);
    files.length = 0;
    bytes = 0;
    const stamp = new Date().toISOString().replace(/[-:.]/g, '');
    const folder = `${key.replace(/[^\w.-]/g, '_')}_${stamp}`;
    const errors: { id?: string; error: string }[] = [];
    /** What was left out of a page that came: an attachment or a picture that could not be read as it should. */
    const skipped: { id: string; title: string; file: string; error: string }[] = [];
    type Saved = { path: string; size: number; sha256: string; mediaType: string };
    const listed: { id: string; title: string; children: string[]; comments: number; attachments: (Saved & { id: string; filename: string })[]; images: (Saved & { src: string })[] }[] = [];
    let fileCount = 0;
    let fileBytes = 0;
    try {
      show('읽는 중', ['로그인과 스페이스를 확인하고 있습니다.']);
      const me = await get('user/current');
      const space = await get('space/' + encodeURIComponent(key), { expand: 'homepage,description.plain' });
      putJson(`${folder}/space.json`, space);
      const all = await pages('content', { spaceKey: key, type: 'page', status: 'current' });
      const ids: string[] = all.map((p) => String(p.id));
      const total = ids.length;
      // A trial takes the home page and what is first under it, so that the tree shows.
      const home = String(space.homepage?.id ?? '');
      const wanted = limit ? [...ids.filter((id) => id === home), ...ids.filter((id) => id !== home)].slice(0, limit) : ids;
      const seen = new Set<string>();
      for (const id of wanted) {
        if (isStopped) throw new Error('멈췄습니다.');
        if (!/^[0-9]+$/.test(id)) throw new Error('페이지 번호가 이상합니다: ' + id);
        if (seen.has(id)) {
          errors.push({ id, error: '목록에 두 번 나왔습니다.' });
          continue;
        }
        seen.add(id);
        show(`읽는 중: ${esc(space.name ?? key)}`, [`페이지 ${seen.size}/${wanted.length}`, `<span class="muted">첨부 ${fileCount}개 (${size(fileBytes)}) · ${esc(me.displayName ?? me.username ?? '')} 계정</span>`], seen.size - 1, wanted.length);
        try {
          const page = await get('content/' + id, { expand: 'body.export_view,body.view,ancestors,version,history,space,extensions.position,metadata.labels' });
          if (page.space?.key && page.space.key !== key) throw new Error('다른 스페이스의 페이지입니다.');
          const children = (await pages(`content/${id}/child/page`)).map((c) => String(c.id));
          const comments = await pages(`content/${id}/child/comment`, { expand: 'body.view,history,extensions.inlineProperties', depth: 'all' });
          const title = String(page.title ?? id);
          const fileName = (s: string) => s.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '').slice(0, 120) || 'file';
          /** A file as it came, kept in the zip; one that is not what it should be is left out and told of. */
          const save = async (url: string, path: string, isWanted: (type: string) => string, expected = 0): Promise<Saved> => {
            const r = await fetchSame(url, '*/*');
            const type = (r.headers.get('content-type') ?? '').split(';')[0].trim();
            const wrong = isWanted(type);
            if (wrong) throw new Error(wrong);
            const blob = await r.blob();
            if (expected && blob.size !== expected) throw new Error(`Confluence에 적힌 크기는 ${expected}바이트인데 받은 파일은 ${blob.size}바이트입니다.`);
            const data = new Uint8Array(await blob.arrayBuffer());
            put(`${folder}/${path}`, data, blob);
            fileCount++;
            fileBytes += blob.size;
            return { path, size: blob.size, sha256: await sha256(data), mediaType: type };
          };
          const attachments = [];
          const names = new Set<string>();
          for (const item of await pages(`content/${id}/child/attachment`, { expand: 'version' })) {
            const aid = String(item.id).replace(/^att/, '');
            const file = String(item.title ?? 'file');
            try {
              if (!/^[0-9]+$/.test(aid)) throw new Error('첨부 번호가 이상합니다.');
              const name = fileName(file);
              const saved = await save(base + item._links.download, `attachments/${id}/${aid}_${name}`, (type) => (type === 'text/html' && !/\.html?$/i.test(name) ? '첨부 대신 다른 화면이 왔습니다.' : ''), Number(item.extensions?.fileSize) || 0);
              attachments.push({ ...saved, id: aid, filename: file, mediaType: String(item.extensions?.mediaType ?? item.metadata?.mediaType ?? '') || saved.mediaType });
              names.add(file.normalize('NFC'));
            } catch (e) {
              if (isStopped) throw e;
              skipped.push({ id, title, file, error: (e as Error).message });
            }
          }
          // The pictures the page shows that are none of its attachments, as a diagram drawn by a macro: each as it is shown.
          const images = [];
          const html = page.body?.export_view?.value ?? page.body?.view?.value;
          const shown = new Set<string>();
          for (const img of typeof html === 'string' ? new DOMParser().parseFromString(html, 'text/html').querySelectorAll('img') : []) {
            const src = img.getAttribute('data-image-src') || img.getAttribute('src') || '';
            if (!src || shown.has(src) || img.matches('.emoticon') || /\/images\/icons\//.test(src)) continue;
            shown.add(src);
            const at = /\/download\/(?:attachments|thumbnails)\/(\d+)\/([^?#]+)/.exec(src);
            let name = '';
            try {
              name = at ? decodeURIComponent(at[2].replace(/\+/g, ' ')).normalize('NFC') : '';
            } catch {}
            if ((at && at[1] === id && names.has(name)) || (at && at[1] !== id)) continue;
            let url: URL;
            try {
              url = new URL(src, location.href);
            } catch {
              continue;
            }
            if (url.protocol !== 'data:' && url.origin !== location.origin) continue;
            const file = name || decodeURIComponent(url.pathname.split('/').pop() ?? '').slice(0, 80) || '그림';
            try {
              const saved = await save(url.href, `images/${id}/${images.length + 1}_${fileName(file)}`, (type) => (type.startsWith('image/') ? '' : `그림 대신 ${type || '알 수 없는 것'}이 왔습니다.`));
              images.push({ ...saved, src });
            } catch (e) {
              if (isStopped) throw e;
              skipped.push({ id, title, file, error: (e as Error).message });
            }
          }
          putJson(`${folder}/pages/${id}.json`, page);
          putJson(`${folder}/comments/${id}.json`, comments);
          listed.push({ id, title: String(page.title ?? ''), children, comments: comments.length, attachments, images });
        } catch (e) {
          if (isStopped) throw e;
          errors.push({ id, error: (e as Error).message });
        }
      }
      const after = (await pages('content', { spaceKey: key, type: 'page', status: 'current' })).length;
      if (after !== total) errors.push({ error: '받는 동안 페이지 수가 바뀌었습니다. 수정을 멈추고 다시 받아 주세요.' });
      const isComplete = !limit && !errors.length && listed.length === total;
      putJson(`${folder}/manifest.json`, {
        source: base, space: key, home, started_at: stamp, expected_pages: total, trial: !!limit, pages: listed, errors, skipped, complete: isComplete, final_pages: after,
        exporter: 'Mira Task 북마클릿 Confluence 2',
      });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(zip());
      a.download = `${folder}.zip`;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
      isRunning = false;
      removeEventListener('beforeunload', onLeave);
      const left = [...errors.map((e) => (e.id ? `페이지 ${e.id}: ` : '') + e.error), ...skipped.map((e) => `${e.title} · ${e.file}: ${e.error}`)];
      show(limit ? '시험으로 받았습니다' : left.length ? '받았지만 빠진 것이 있습니다' : '다 받았습니다', [
        `페이지 ${listed.length}쪽, 댓글 ${listed.reduce((n, p) => n + p.comments, 0)}개, 첨부와 그림 ${fileCount}개 (${size(fileBytes)})`,
        `<b>${esc(folder)}.zip</b>을 내려받았습니다.`,
        ...left.slice(0, 5).map((e) => `<span class="error">${esc(e)}</span>`),
        left.length > 5 ? `<span class="error">그 밖에 ${left.length - 5}건 더. manifest.json에 모두 있습니다.</span>` : '',
        left.length ? '<span class="muted">빠진 것은 빼고 가져올 수 있습니다. 이 파일을 Mira Task의 관리 › 가져오기에 올립니다.</span>' : '<span class="muted">이 파일을 Mira Task의 관리 › 가져오기에 올립니다.</span>',
      ].filter(Boolean));
    } catch (e) {
      isRunning = false;
      removeEventListener('beforeunload', onLeave);
      if (host.isConnected) ask((e as Error).message);
    }
  };

  ask();
}
