import { CONTEXT, PROMPT_LIMIT } from '../shared/aiText.ts';
import { isLanguage, type Language } from '../shared/locales.ts';
import type { AiFeature, AiModels } from '../shared/types.ts';
import type { Db } from './db.ts';

/** Talks to LM Studio, or any other server with the OpenAI chat API. */
export interface LlmConfig {
  enabled?: boolean;
  /** The parts of the AI that the 슈퍼관리자 turned off, while the rest goes on. */
  off?: Set<AiFeature>;
  featureSignal?: AbortSignal;
  url: string;
  /** What LM Studio asks for when it requires authentication, sent as a bearer token. */
  token?: string;
  /** The one to use as long as it is there. */
  model?: string;
  /** Turns text into numbers that say what it means, for the search. */
  embedModel?: string;
  /** How long a card is left alone before the AI gives it labels, in ms. */
  labelDelay?: number;
  /** For comparing runs, as evaluations do: every request is sent with this temperature and seed, whatever it asks. */
  temperature?: number;
  seed?: number;
}

/** A number from the environment, where it is set. */
const numberOf = (value: string | undefined) => (value?.trim() && Number.isFinite(Number(value)) ? Number(value) : undefined);

export const llmFromEnv = (): LlmConfig => ({
  url: (process.env.LLM_URL || 'http://localhost:1234/v1').replace(/\/+$/, ''),
  token: process.env.LLM_TOKEN || undefined,
  model: process.env.LLM_MODEL || undefined,
  embedModel: process.env.EMBED_MODEL || 'text-embedding-bge-m3',
  labelDelay: Number(process.env.LABEL_DELAY) || undefined,
  temperature: numberOf(process.env.LLM_TEMPERATURE),
  seed: numberOf(process.env.LLM_SEED),
});

export class LlmError extends Error {}

/**
 * In what language the AI writes what the whole team reads: labels, board guides and the answers of AI agents. It is
 * the language the server was set up in, which the 슈퍼관리자 may change; Korean on servers from before.
 */
export function teamLanguage(db: Db): Language {
  const value = (db.prepare("SELECT value FROM settings WHERE key = 'aiLanguage'").get() as { value: string } | undefined)?.value;
  return isLanguage(value) ? value : 'ko';
}
export const AI_DISABLED = 'AI 기능이 비활성화되어 있습니다.';
/** Who has turned the AI summaries off for themselves. */
export const SUMMARIES_OFF_FOR_ME = '내 계정에서 AI 요약을 껐습니다. 내 계정 › 화면에서 켤 수 있습니다.';

/** Whether who has these settings (`users.settings`, as kept) turned the AI summaries off for themselves. */
export function isSummariesOffFor(settings: string | undefined): boolean {
  try {
    return JSON.parse(settings ?? '{}').aiSummaries === false;
  } catch {
    return false;
  }
}
export const AI_FEATURE_OFF = '이 AI 기능은 꺼져 있습니다.';
/** Whether the AI is on, and with `feature` that part of it too. */
export const aiOn = (config: LlmConfig, feature?: AiFeature) => config.enabled !== false && !(feature && config.off?.has(feature));
export function requireAi(config: LlmConfig) {
  if (config.enabled === false || config.featureSignal?.aborted) throw new LlmError(AI_DISABLED);
}
export const aiSignal = (config: LlmConfig, signal: AbortSignal) => config.featureSignal ? AbortSignal.any([signal, config.featureSignal]) : signal;

/**
 * The address of a server with the OpenAI API, as an admin may write it: '192.168.0.10:1234', a name, or a whole URL.
 * Without a path it is LM Studio's, /v1. Null when it is not an address of http or https.
 */
export function serverUrl(text: string): string | null {
  const written = /^[a-z]+:\/\//i.test(text.trim()) ? text.trim() : `http://${text.trim()}`;
  try {
    const url = new URL(written);
    if (!['http:', 'https:'].includes(url.protocol) || !url.hostname || url.search || url.hash || url.username) return null;
    const path = url.pathname.replace(/\/+$/, '');
    return `${url.origin}${path || '/v1'}`;
  } catch {
    return null;
  }
}

/** Quick on an ordinary computer: as LM Studio and as Ollama name it. */
const PREFERRED = ['google/gemma-4-e4b', 'gemma4:e4b'];
const OFFLINE = 'AI 서버에 연결할 수 없습니다. LM Studio를 켜고 서버를 시작해 주세요.';

const REFUSED = 'AI 서버가 API 토큰을 요구하거나, 적은 토큰이 맞지 않습니다. 관리자 설정의 AI 서버에 LM Studio의 토큰을 적어 주세요.';

/** The headers that every request to the server has: the token, when there is one. */
export const headersOf = ({ token }: Pick<LlmConfig, 'token'>, more: Record<string, string> = {}): Record<string, string> =>
  token ? { ...more, authorization: `Bearer ${token}` } : more;

const getJson = async (url: string, token: string | undefined, featureSignal?: AbortSignal) => {
  const res = await fetch(url, { signal: featureSignal ? AbortSignal.any([AbortSignal.timeout(5000), featureSignal]) : AbortSignal.timeout(5000), redirect: 'error', headers: headersOf({ token }) }).catch(() => {
    throw new LlmError(OFFLINE);
  });
  if (res.status === 401 || res.status === 403) throw new LlmError(REFUSED);
  return res.ok ? ((await res.json().catch(() => null)) as { data?: any[] } | null) : null;
};

export async function listModels(config: LlmConfig): Promise<AiModels> {
  requireAi(config);
  const { url, token, model, featureSignal, embedModel } = config;
  // LM Studio's own list also says which models are in memory.
  const own = url.endsWith('/v1') ? await getJson(`${url.slice(0, -3)}/api/v0/models`, token, featureSignal) : null;
  const list = Array.isArray(own?.data) ? own : await getJson(`${url}/models`, token, featureSignal);
  const isEmbedding = (id: string) => id === embedModel || id.split(':')[0] === embedModel;
  const listed = (list?.data ?? []).filter((m) => typeof m?.id === 'string');
  const embeds = listed.some((m) => isEmbedding(m.id));
  // Ollama lists the embedding models among the others, by names such as bge-m3, and says nothing of their kind.
  const looksEmbedding = (m: { id: string; type?: string }) => m.type === 'embeddings' || EMBEDDING_NAME.test(m.id) || isEmbedding(m.id);
  const embeddings = listed.filter(looksEmbedding).map((m) => m.id as string);
  const models = listed
    .filter((m) => !looksEmbedding(m))
    .map((m) => ({ id: m.id as string, loaded: m.state === 'loaded', ...(typeof m.loaded_context_length === 'number' && { context: m.loaded_context_length as number }) }));
  const score = (m: { id: string; loaded: boolean }) =>
    (m.id === model ? 4 : 0) + (m.loaded ? 2 : 0) + (PREFERRED.includes(m.id) ? 1 : 0);
  const best = models.toSorted((a, b) => score(b) - score(a))[0];
  return { models, auto: best?.id ?? null, needs: CONTEXT, embeds, embeddings, embedModel: embedModel ?? null };
}

/** Names that embedding models go by, where the server does not say what a model is for. */
const EMBEDDING_NAME = /embed|(?:^|[/_-])(?:bge|e5|gte|minilm|mpnet|mxbai|nomic|jina|snowflake-arctic|multilingual-e5)(?:[-_:.]|$)/i;

/** Whether `model` makes embeddings at `config`'s server: it is asked for one. */
export async function canEmbed(config: LlmConfig, model: string): Promise<boolean> {
  const res = await fetch(`${config.url}/embeddings`, {
    method: 'POST',
    signal: AbortSignal.timeout(30_000),
    redirect: 'error',
    headers: headersOf(config, { 'content-type': 'application/json' }),
    body: JSON.stringify({ model, input: ['확인'] }),
  }).catch(() => null);
  const data = res?.ok ? ((await res.json().catch(() => null)) as { data?: { embedding?: unknown }[] } | null)?.data : null;
  return Array.isArray(data?.[0]?.embedding) && (data[0].embedding as unknown[]).length > 0;
}

export const NO_EMBED_MODEL = 'AI 서버에 임베딩 모델(bge-m3)이 없어 비슷한 카드 찾기를 켜지 않았습니다. LM Studio에서 bge-m3를 받아 주세요. 이름이 text-embedding-bge-m3가 아니면 서버의 EMBED_MODEL에 그 이름을 적어 주세요.';
export const NO_CHAT_MODEL = 'AI 서버에 대화용 모델이 없습니다. LM Studio에서 대화용 모델(예: Gemma 4 E4B)을 받아 주세요. 임베딩 모델만으로는 AI 기능을 쓸 수 없습니다.';

/**
 * Whether the AI can be turned on at `config`: the server answers, takes the token, and has a model to talk with.
 * The problem, said for the 슈퍼관리자, or null; `embeds` says whether search by meaning can work there too.
 */
export async function aiReadiness(config: LlmConfig): Promise<{ problem: string | null; embeds: boolean }> {
  const found = await listModels({ ...config, enabled: true, featureSignal: undefined }).catch((e: unknown) => e);
  if (found instanceof Error) return { problem: found instanceof LlmError ? found.message : OFFLINE, embeds: false };
  const { auto, embeds = false } = found as AiModels;
  return { problem: auto ? null : NO_CHAT_MODEL, embeds };
}

export type LlmPart = { thought: string } | { text: string } | { cut: true } | { probs: Tok[] };

/** A token of what the model wrote, as its bytes, and how likely the model held it, where it was asked to say. */
export type Tok = { bytes: number[]; p: number };

/**
 * How sure the model was of a value it wrote, as `re` finds it in `text` by its first group: how likely it held each
 * token of the value, together. Null where the server said nothing of it, or what it said is not of this text.
 */
export function sureOf(toks: Tok[], text: string, re: RegExp): number | null {
  const found = new RegExp(re.source, `${re.flags.replace('d', '')}d`).exec(text)?.indices?.[1];
  if (!found || !toks.length) return null;
  const bytes = new TextEncoder();
  if (toks.reduce((n, t) => n + t.bytes.length, 0) !== bytes.encode(text).length) return null;
  const from = bytes.encode(text.slice(0, found[0])).length;
  const to = bytes.encode(text.slice(0, found[1])).length;
  let at = 0;
  let p = 1;
  for (const t of toks) {
    const end = at + t.bytes.length;
    if (end > from && at < Math.max(to, from + 1)) p *= t.p;
    at = end;
  }
  return Math.round(p * 1000) / 1000;
}

/** Starts an answer. Resolves once the model has accepted the request. */
export async function ask(
  config: LlmConfig,
  request: { model?: string; system: string; prompt: string; deep: boolean; temperature?: number; probs?: boolean },
  requestedSignal: AbortSignal,
): Promise<AsyncGenerator<LlmPart>> {
  requireAi(config);
  const signal = aiSignal(config, requestedSignal);
  const started = performance.now();
  const endpoint = { ...config };
  const size = request.system.length + request.prompt.length;
  // Every feature keeps to the limit; one that does not would have the model forget the start of what it was told.
  if (size > PROMPT_LIMIT) console.warn(`AI 요청이 한도를 넘었습니다: ${size}자 (한도 ${PROMPT_LIMIT}자)`);
  const model = request.model ?? (await listModels(endpoint)).auto;
  if (!model) throw new LlmError('쓸 수 있는 AI 모델이 없습니다. LM Studio에서 모델을 받아 주세요.');

  // How likely the model held each token it wrote, where asked: a server that does not say is asked again without it.
  let probs = !!request.probs;
  const send = (effort?: string) =>
    fetch(`${endpoint.url}/chat/completions`, {
      method: 'POST',
      signal,
      redirect: 'error',
      headers: headersOf(endpoint, { 'content-type': 'application/json' }),
      body: JSON.stringify({
        model,
        stream: true,
        temperature: config.temperature ?? request.temperature ?? 0.4,
        ...(config.seed !== undefined && { seed: config.seed }),
        ...(effort && { reasoning_effort: effort }),
        ...(probs && { logprobs: true }),
        messages: [
          { role: 'system', content: request.system },
          { role: 'user', content: request.prompt },
        ],
      }),
    }).catch((e) => {
      if (signal.aborted) throw e;
      throw new LlmError(OFFLINE);
    });

  requireAi(config);
  let res = await send(request.deep ? 'high' : 'none');
  let problem = res.ok ? '' : await readError(res);
  if (res.status === 400 && probs && /logprob/i.test(problem)) {
    probs = false;
    res = await send(request.deep ? 'high' : 'none');
    problem = res.ok ? '' : await readError(res);
  }
  if (res.status === 400 && /reasoning/i.test(problem)) {
    // Not every model lets you set how much it thinks.
    res = await send();
    problem = res.ok ? '' : await readError(res);
  }
  if (!res.ok || !res.body) throw new LlmError(`AI가 요청을 받지 못했습니다. (${problem || res.status})`);
  const parts = read(res.body);
  return process.env.LLM_TIMING_LOG === '1' ? measure(parts, started, request.deep, signal) : parts;
}

async function* measure(parts: AsyncGenerator<LlmPart>, started: number, deep: boolean, signal: AbortSignal): AsyncGenerator<LlmPart> {
  let firstPartMs: number | null = null;
  let last = started;
  let longestGap = 0;
  let outcome = 'closed';
  try {
    for await (const part of parts) {
      if ('text' in part || 'thought' in part) {
        const now = performance.now();
        if (firstPartMs === null) firstPartMs = Math.round(now - started);
        else longestGap = Math.max(longestGap, now - last);
        last = now;
      }
      yield part;
    }
    outcome = 'finished';
  } catch (e) {
    outcome = 'failed';
    throw e;
  } finally {
    const end = performance.now();
    console.info('LLM timing', JSON.stringify({
      deep, outcome: signal.aborted ? 'aborted' : outcome, firstPartMs,
      longestGapMs: firstPartMs === null ? null : Math.round(Math.max(longestGap, end - last)),
      totalMs: Math.round(end - started),
    }));
  }
}

async function readError(res: Response) {
  const text = await res.text().catch(() => '');
  try {
    const { error } = JSON.parse(text);
    return String(error?.message ?? error).slice(0, 300);
  } catch {
    return text.slice(0, 300);
  }
}

async function* read(body: ReadableStream<Uint8Array>): AsyncGenerator<LlmPart> {
  let buffer = '';
  let finished = false;
  for await (const chunk of body.pipeThrough(new TextDecoderStream() as any) as unknown as AsyncIterable<string>) {
    const lines = (buffer + chunk).split('\n');
    buffer = lines.pop()!;
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') return;
      const json = JSON.parse(data);
      if (json.error) throw new LlmError(`AI가 답을 쓰다가 멈췄습니다. (${String(json.error.message ?? json.error).slice(0, 300)})`);
      const choice = json.choices?.[0];
      const thought = choice?.delta?.reasoning_content ?? choice?.delta?.reasoning;
      if (thought) yield { thought };
      if (choice?.delta?.content) yield { text: choice.delta.content };
      const toks = choice?.logprobs?.content;
      if (Array.isArray(toks) && toks.length) yield { probs: toks.map((t: { bytes?: number[]; token?: string; logprob?: number }) => ({ bytes: t.bytes ?? [...new TextEncoder().encode(t.token ?? '')], p: Math.exp(t.logprob ?? 0) })) };
      if (choice?.finish_reason === 'length') yield { cut: true };
      if (choice?.finish_reason) finished = true;
    }
  }
  if (!finished) throw new LlmError('AI가 답을 쓰다가 연결이 끊겼습니다.');
}
