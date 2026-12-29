import { getLanguage } from '../i18n.ts';
import { ApiError, queryClient } from '../api.ts';
import type { HelpFound } from '../../../shared/types.ts';

type Line = { thought: string } | { text: string } | { cut: true } | { done: true } | { error: string } | HelpFound;

/** Asks the model and reports the answer as it is written. */
export async function askAi(
  request: { system: string; prompt: string; deep: boolean } | object,
  on: { thought: (part: string) => void; text: (part: string) => void; cut: () => void; sources?: (found: HelpFound) => void },
  signal: AbortSignal,
  /** Where else the server answers, from what it knows itself. */
  path = '/api/ai',
): Promise<void> {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'x-mira': '1', 'accept-language': getLanguage(), 'content-type': 'application/json' },
    body: JSON.stringify(request),
    signal,
  }).catch((e) => {
    throw signal.aborted ? e : new ApiError(0, '서버에 연결할 수 없습니다. 네트워크를 확인해 주세요.');
  });
  if (!res.ok || !res.body) {
    if (res.status === 401) void queryClient.invalidateQueries({ queryKey: ['me'] });
    const data = await res.json().catch(() => ({}));
    throw new ApiError(res.status, data.error ?? 'AI에 요청하지 못했습니다.');
  }
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  for (let buffer = ''; ; ) {
    const { done, value } = await reader.read();
    if (done) throw new ApiError(0, 'AI 답을 받다가 연결이 끊겼습니다.');
    const lines = (buffer + value).split('\n');
    buffer = lines.pop()!;
    for (const text of lines) {
      const line = JSON.parse(text) as Line;
      if ('done' in line) return;
      if ('error' in line) throw new ApiError(502, line.error);
      if ('sources' in line) on.sources?.(line);
      else if ('thought' in line) on.thought(line.thought);
      else if ('text' in line) on.text(line.text);
      else on.cut();
    }
  }
}
