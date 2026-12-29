import { type ComponentProps, lazy, useEffect, useState } from 'react';
import type { BodyEditor as RealBodyEditor } from './BodyEditor.tsx';

// Windows that are opened now and then are loaded when they are opened, not with the page: the page comes sooner.
// A Guard (Guard.tsx) or a Suspense around each shows nothing for the moment that takes.
export const AdminDialog = lazy(() => import('./AdminDialog.tsx').then((m) => ({ default: m.AdminDialog })));
export const AccountDialog = lazy(() => import('./AccountDialog.tsx').then((m) => ({ default: m.AccountDialog })));
export const HelpDialog = lazy(() => import('./HelpDialog.tsx').then((m) => ({ default: m.HelpDialog })));
export const TeamDialog = lazy(() => import('./TeamDialog.tsx').then((m) => ({ default: m.TeamDialog })));
export const MembersDialog = lazy(() => import('./MembersDialog.tsx').then((m) => ({ default: m.MembersDialog })));
export const WebhooksDialog = lazy(() => import('./WebhooksDialog.tsx').then((m) => ({ default: m.WebhooksDialog })));
export const BoardMoveDialog = lazy(() => import('./BoardMove.tsx').then((m) => ({ default: m.BoardMoveDialog })));
export const TrashBinDialog = lazy(() => import('./TrashBinDialog.tsx').then((m) => ({ default: m.TrashBinDialog })));

// The editor, and what shows text as it does, a third of the page: loaded right after the page is up, while the board
// comes, so that it is there by the time a card is opened; and in any case where one is shown, which waits for it.
const bodyEditor = () => import('./BodyEditor.tsx');
const proseView = () => import('./ProseView.tsx');
let LoadedBodyEditor: typeof RealBodyEditor | null = null;
const loadBodyEditor = () => bodyEditor().then((m) => (LoadedBodyEditor = m.BodyEditor));
/**
 * Only the body waits for it, in a place of its size: the rest of the card is there at once. Drawn once it has come,
 * as any other part, not by a Suspense, under which the editor is not on the page yet when its own effects run.
 */
export function BodyEditor(props: ComponentProps<typeof RealBodyEditor>) {
  const [, setLoaded] = useState(!!LoadedBodyEditor);
  useEffect(() => {
    if (!LoadedBodyEditor) void loadBodyEditor().then(() => setLoaded(true), () => undefined);
  }, []);
  return LoadedBodyEditor ? <LoadedBodyEditor {...props} /> : <div className="body-wait" aria-busy="true" />;
}
export const ProseView = lazy(() => proseView().then((m) => ({ default: m.ProseView })));
export const Versions = lazy(() => import('./Versions.tsx').then((m) => ({ default: m.Versions })));
export const loadEditorSoon = () => void Promise.all([loadBodyEditor(), proseView()]).catch(() => undefined);
