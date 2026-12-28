import { withoutFile } from '../../shared/richText.ts';
import { type FileInfo, isPicture, MAX_FILE_MB } from '../../shared/types.ts';
import { type App, fail } from '../core.ts';
import type { Ctx } from '../ctx.ts';
import { tx } from '../db.ts';
import { DiskFull, FileTooLarge } from '../files.ts';
import { ENDED } from '../auth.ts';
import { stillIn } from './accounts.ts';

/** Files attached to cards. */
export function fileRoutes(app: App, x: Ctx) {
  const { db, run, emit, now, files, fileTexts, sweepFiles, cardRow, cardOf, fileRow, touch, updateCard } = x;

  /** The body of the request is the file itself. */
  app.post('/api/cards/:id/files', async (c) => {
    const card = cardRow(c);
    const tooLarge = () => fail(413, '파일은 {0}MB까지 올릴 수 있습니다.', { 0: MAX_FILE_MB });
    const max = MAX_FILE_MB * 1024 * 1024;
    if (Number(c.req.header('content-length')) > max) throw tooLarge();
    // macOS sends Hangul in file names as separate letters.
    const name = (c.req.query('name') ?? '').normalize('NFC').replace(/[\x00-\x1f/\\]/g, '').trim().slice(0, 200) || '파일';
    const type = (c.req.header('content-type') ?? '').split(';')[0].trim().toLowerCase().slice(0, 100) || 'application/octet-stream';
    let saved!: FileInfo;
    try {
      await files.add(c.req.raw.body as any, max, (id, size) => {
        // Not kept for a login that ended while the file was on its way, as by the account being turned off.
        if (!stillIn(x.get, c)) throw fail(401, ENDED);
        cardRow(c); // the card may have been deleted while the file was on its way
        saved = { id, name, type, size, userId: c.get('user').id, createdAt: now() };
        run('INSERT INTO files VALUES (?, ?, ?, ?, ?, ?, ?)', id, card.id, saved.userId, name, type, size, saved.createdAt);
        touch(card.id);
      }, Number(c.req.header('content-length')) || 0);
    } catch (e) {
      if (e instanceof DiskFull) throw fail(507, '서버 디스크 공간이 모자라 파일을 올릴 수 없습니다. 관리자에게 알려 주세요.');
      throw e instanceof FileTooLarge ? tooLarge() : e;
    }
    fileTexts.add(saved.id);
    emit({ type: 'board', boardId: card.board_id });
    return c.json(saved, 201);
  });

  app.get('/api/files/:id', (c) => {
    const f = fileRow(c, 'see');
    const file = files.read(f.id);
    if (!file) throw fail(404, '서버에 파일이 없습니다.');
    // Anything else could run scripts as one of our own pages, so browsers are told to save it.
    const isShown = isPicture(f.type) || f.type === 'application/pdf';
    const isSafe = isShown && f.type !== 'image/svg+xml';
    const encoded = encodeURIComponent(f.name).replace(/['()*]/g, (x) => `%${x.charCodeAt(0).toString(16).toUpperCase()}`);
    return c.body(file.stream as any, 200, {
      'content-type': isShown ? f.type : 'application/octet-stream',
      'content-length': String(file.size),
      'content-disposition': `${isSafe ? 'inline' : 'attachment'}; filename*=UTF-8''${encoded}`,
      'x-content-type-options': 'nosniff',
      'cache-control': 'private, max-age=31536000, immutable',
      // The built-in PDF viewer does not open in a sandbox.
      ...(f.type === 'application/pdf' ? {} : { 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" }),
    });
  });

  /** Also takes the picture out of the card's body. */
  app.delete('/api/files/:id', (c) => {
    const f = fileRow(c, 'work');
    const card = cardOf(f);
    tx(db, () => {
      run('DELETE FROM files WHERE id = ?', f.id);
      if (card.description.includes(f.id)) {
        updateCard(card.id, card.board_id, { description: withoutFile(JSON.parse(card.description), f.id) }, c.get('user').id);
      }
    });
    sweepFiles();
    emit({ type: 'board', boardId: card.board_id });
    return c.json({ ok: true });
  });

}
