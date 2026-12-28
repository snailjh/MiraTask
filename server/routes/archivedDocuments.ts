import { type App, fail } from '../core.ts';
import type { Ctx } from '../ctx.ts';

/** Download-only access to original HWPX snapshots after document boards were retired. */
export function archivedDocumentRoutes(app: App, x: Ctx) {
  app.get('/api/cards/:id/archived-documents/:versionId', (c) => {
    const card = x.cardRow(c, 'see');
    const snapshot = x.get<{ bytes: Uint8Array }>('SELECT bytes FROM document_versions WHERE card_id = ? AND id = ?', card.id, Number(c.req.param('versionId')) || 0);
    if (!snapshot) throw fail(404, '보관된 원본을 찾을 수 없습니다.');
    c.header('Cache-Control', 'no-store');
    c.header('Content-Type', 'application/hwp+zip');
    c.header('Content-Disposition', `attachment; filename="card-${card.number}.hwpx"`);
    return c.body(new Uint8Array(snapshot.bytes));
  });
}
