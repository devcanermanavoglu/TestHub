import { ServiceUnavailableException } from '@nestjs/common';
import { config } from '../../common/infra/config';

export const aiConfigured = () => !!(config.AI_BASE_URL && config.AI_API_KEY);

type Message = { role: 'system' | 'user' | 'assistant'; content: string };

type Target = { model: string; key: string };
const benchedUntil = new Map<string, number>();
const targets = (): Target[] =>
  [
    { model: config.AI_MODEL, key: config.AI_API_KEY ?? '' },
    { model: config.AI_FALLBACK_MODEL ?? '', key: config.AI_FALLBACK_API_KEY ?? '' },
  ].filter((t) => t.model && t.key);

/**
 * One chat completion against the OpenAI-compatible AI API; the key stays on the server.
 * A busy model (model_capacity_exhausted) is waited for once when it frees up within 20 s,
 * otherwise, or when it does not answer in 60 s, the fallback model answers. Returns which model replied.
 */
// The provider allows one request at a time per model and key: calls to a model wait their turn here.
const queues = new Map<string, Promise<unknown>>();
const pending = new Map<string, number>();
function oneAtATime<T>(model: string, fn: () => Promise<T>): Promise<T> {
  pending.set(model, (pending.get(model) ?? 0) + 1);
  const run = (queues.get(model) ?? Promise.resolve())
    .catch(() => undefined)
    .then(fn)
    .finally(() => pending.set(model, (pending.get(model) ?? 1) - 1));
  queues.set(model, run);
  return run;
}
const concurrencyLimited = (e?: { code?: string; message?: string }) =>
  /concurren|eşzamanlı/i.test(`${e?.code} ${e?.message}`);

export function chat(messages: Message[], opts: { maxTokens?: number; json?: boolean } = {}) {
  return chatOnce(messages, opts);
}

async function chatOnce(messages: Message[], opts: { maxTokens?: number; json?: boolean }) {
  if (!aiConfigured())
    throw new ServiceUnavailableException('AI is not configured (AI_BASE_URL / AI_API_KEY)');
  let lastError = '';
  // Skip a model that was busy or slow in the last 5 minutes instead of paying its timeout every call.
  const fresh = targets().filter((t) => (benchedUntil.get(t.model) ?? 0) < Date.now());
  // Shortest queue first (primary wins ties), so both models work in parallel.
  const all = (fresh.length ? fresh : targets())
    .map((t, i) => ({ t, i }))
    .sort((a, b) => (pending.get(a.t.model) ?? 0) - (pending.get(b.t.model) ?? 0) || a.i - b.i)
    .map(({ t }) => t);
  let busyRetries = 0;
  next: for (const [i, t] of all.entries()) {
    const last = i === all.length - 1;
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await oneAtATime(t.model, () =>
        // Benched while this call waited its turn: hand over at once instead of waiting for a timeout.
        !last && (benchedUntil.get(t.model) ?? 0) > Date.now()
          ? Promise.resolve(new Error('skipped, busy or slow a moment ago'))
          : fetch(`${config.AI_BASE_URL!.replace(/\/$/, '')}/chat/completions`, {
              method: 'POST',
              headers: { 'content-type': 'application/json', 'x-api-key': t.key },
              body: JSON.stringify({
                model: t.model,
                messages,
                max_tokens: opts.maxTokens ?? 16000,
                temperature: 0.2,
                reasoning_effort: 'low',
                ...(opts.json ? { response_format: { type: 'json_object' } } : {}),
              }),
              // A slow primary hands over to the fallback instead of eating the whole budget.
              signal: AbortSignal.timeout(last ? 240_000 : 60_000),
            })
              // Read the body inside the turn: the provider counts the request open until it is fully read.
              .then(async (r) => ({
                ok: r.ok,
                status: r.status,
                json: (await r.json().catch(() => ({}))) as unknown,
              }))
              .catch((e: Error) => e),
      );
      if (res instanceof Error) {
        lastError = `${t.model} did not answer (${res.message})`;
        benchedUntil.set(t.model, Date.now() + 5 * 60_000);
        if (last) throw new ServiceUnavailableException(`AI request failed: ${lastError}`);
        continue next;
      }
      const json = res.json as {
        choices?: { message?: { content?: string } }[];
        usage?: Record<string, number>;
        error?: { code?: string; message?: string; evren?: { resets_at?: string } };
      };
      if (res.ok && json.choices?.[0]?.message?.content != null)
        return { content: json.choices[0].message.content, usage: json.usage ?? {}, model: t.model };
      // Another request on this key is still open (e.g. another API instance): wait and retry instead of failing.
      if (concurrencyLimited(json.error) && attempt < 1) {
        await new Promise((r) => setTimeout(r, 3000));
        attempt = -1;
        if (++busyRetries > 40)
          throw new ServiceUnavailableException(`AI request failed: ${t.model} stayed busy`);
        continue;
      }
      if (json.error?.code !== 'model_capacity_exhausted') {
        lastError = `${t.model}: ${json.error?.message ?? `HTTP ${res.status}`}`;
        if (last) throw new ServiceUnavailableException(`AI request failed (${lastError})`);
        continue next;
      }
      lastError = `${t.model} is busy`;
      if (!last) benchedUntil.set(t.model, Date.now() + 5 * 60_000);
      const wait = json.error.evren?.resets_at
        ? Date.parse(json.error.evren.resets_at) - Date.now() + 1000
        : -1;
      if (attempt > 0 || wait <= 0 || wait > 20_000) break;
      await new Promise((r) => setTimeout(r, wait));
    }
  }
  throw new ServiceUnavailableException(`AI request failed: ${lastError}, try again in a minute`);
}
