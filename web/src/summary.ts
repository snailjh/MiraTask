import { getLanguage, t } from './i18n.ts';
import { useAiEnabled } from './api.ts';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { hashOf, type Stream, type SummaryKind } from '../../shared/summary.ts';
import { writeKind } from '../../shared/summaryFacts.ts';
import { withSymbols } from '../../shared/symbols.ts';
import type { StoredSummary } from '../../shared/types.ts';
import { api, queryClient } from './api.ts';
import { askAi } from './livenote/client.ts';

export type { Task } from '../../shared/summary.ts';

/** What was written without being asked for, by board and kind. */
const tried = new Set<string>();

const stream: Stream = (request, text, signal) => askAi({ ...request, deep: false, feature: 'summaries' }, { thought: () => {}, text, cut: () => {} }, signal);

/**
 * What the AI has made of `facts`, which are null while they are being loaded. Written once when there is none yet,
 * then when the user asks for it, and by the server every few hours, which keeps it for them; or else each time the page is opened.
 */
export function useSummary(boardId: number, kind: SummaryKind, facts: string | null, name: string) {
  const language = getLanguage();
  const aiEnabled = useAiEnabled('summaries');
  const key = ['summaries', boardId, kind, language];
  const stored = useQuery({ enabled: aiEnabled, queryKey: key, queryFn: () => api<StoredSummary>('GET', `/boards/${boardId}/summaries/${kind}`) });
  const [draft, setDraft] = useState<string | null>(null); // while it is being written, and empty until the first word
  const [error, setError] = useState<string | null>(null);
  const running = useRef<AbortController | null>(null);

  useEffect(
    () => () => {
      running.current?.abort();
      running.current = null;
      setDraft(null);
      setError(null);
    },
    [boardId, kind, aiEnabled, language],
  );

  const write = async () => {
    if (!aiEnabled || facts === null || running.current) return;
    const stop = new AbortController();
    running.current = stop;
    setError(null);
    try {
      const text = await writeKind(kind, facts, name, stream, (t) => !stop.signal.aborted && setDraft(t), stop.signal);
      if (stop.signal.aborted) return;
      queryClient.setQueryData<StoredSummary>(key, (old) => ({ every: 0, ...old, text, factsHash: hashOf(facts), writtenAt: new Date().toISOString(), error: null }));
      await api('PUT', `/boards/${boardId}/summaries/${kind}`, { facts, text, language }).catch(() => setError(t('요약을 저장하지 못했습니다. 새로 고치면 사라집니다.')));
    } catch (e) {
      if (!stop.signal.aborted) setError((e as Error).message);
    } finally {
      if (running.current === stop) running.current = null;
      if (!stop.signal.aborted) setDraft(null);
    }
  };

  // One that was never written is written at once, the first time it is shown, and tried only once while the page is open.
  const data = stored.data;
  const isMissing = aiEnabled && !!data && !data.text && facts !== null && draft === null && !running.current && !tried.has(`${boardId} ${kind} ${language}`);
  useEffect(() => {
    if (!isMissing) return;
    tried.add(`${boardId} ${kind} ${language}`);
    void write();
  }, [isMissing]);

  // When the admin has chosen so, one that the board has outgrown is written anew as the page is opened: once, from what the server has now.
  const opened = useRef<string | null>(null);
  const isOutgrown = aiEnabled && !!data?.text && data.every < 0 && !stored.isFetching && facts !== null && hashOf(facts) !== data.factsHash && draft === null && !running.current;
  const at = `${boardId} ${kind} ${language}`;
  useEffect(() => {
    if (!isOutgrown || opened.current === at) return;
    opened.current = at;
    void write();
  }, [isOutgrown, at]);
  // Once the page has shown it as it is, a later change is left to the user, as it is with the hours.
  useEffect(() => {
    if (data?.text && !stored.isFetching && facts !== null && !isOutgrown) opened.current = at;
  }, [!!data?.text, stored.isFetching, facts !== null, isOutgrown, at]);

  const text = withSymbols(draft || data?.text || '');
  const isWriting = draft !== null;
  return {
    text: aiEnabled ? text : '',
    isLoading: stored.isPending,
    isWriting,
    /** There is an old one, which stays until there is something new to read. */
    isAgain: isWriting && !!data?.text,
    isStale: draft === '' && !!data?.text,
    error: error ?? (!isWriting && !data?.text ? data?.error : null) ?? null,
    writtenAt: data?.writtenAt ?? null,
    /** Whether the board has changed since it was written. */
    isChanged: facts !== null && !!data?.factsHash && hashOf(facts) !== data.factsHash,
    every: data?.every ?? 0,
    canWrite: aiEnabled && facts !== null,
    write: () => void write(),
    stop: () => {
      running.current?.abort();
      running.current = null;
      setDraft(null);
    },
  };
}
