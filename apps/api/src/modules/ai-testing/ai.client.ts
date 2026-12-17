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
 * otherwise, or when it does not answer in 120 s, the fallback model answers. Returns which model replied.
 */
export async function chat(messages: Message[], opts: { maxTokens?: number } = {}) {
  if (!aiConfigured()) throw new ServiceUnavailableException('AI is not configured (AI_BASE_URL / AI_API_KEY)');
  let lastError = '';
  // Skip a model that was busy or slow in the last 5 minutes instead of paying its timeout every call.
  const fresh = targets().filter((t) => (benchedUntil.get(t.model) ?? 0) < Date.now());
  const all = fresh.length ? fresh : targets();
  next: for (const [i, t] of all.entries()) {
    const last = i === all.length - 1;
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await fetch(`${config.AI_BASE_URL!.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': t.key },
        body: JSON.stringify({ model: t.model, messages, max_tokens: opts.maxTokens ?? 4000, temperature: 0.2, reasoning_effort: 'low' }),
        // A slow primary hands over to the fallback instead of eating the whole budget.
        signal: AbortSignal.timeout(last ? 240_000 : 120_000),
      }).catch((e: Error) => e);
      if (res instanceof Error) {
        lastError = `${t.model} did not answer (${res.message})`;
        benchedUntil.set(t.model, Date.now() + 5 * 60_000);
        if (last) throw new ServiceUnavailableException(`AI request failed: ${lastError}`);
        continue next;
      }
      const json = (await res.json().catch(() => ({}))) as {
        choices?: { message?: { content?: string } }[];
        usage?: Record<string, number>;
        error?: { code?: string; message?: string; evren?: { resets_at?: string } };
      };
      if (res.ok && json.choices?.[0]?.message?.content != null) return { content: json.choices[0].message.content, usage: json.usage ?? {}, model: t.model };
      if (json.error?.code !== 'model_capacity_exhausted') {
        lastError = `${t.model}: ${json.error?.message ?? `HTTP ${res.status}`}`;
        if (last) throw new ServiceUnavailableException(`AI request failed (${lastError})`);
        continue next;
      }
      lastError = `${t.model} is busy`;
      if (!last) benchedUntil.set(t.model, Date.now() + 5 * 60_000);
      const wait = json.error.evren?.resets_at ? Date.parse(json.error.evren.resets_at) - Date.now() + 1000 : -1;
      if (attempt > 0 || wait <= 0 || wait > 20_000) break;
      await new Promise((r) => setTimeout(r, wait));
    }
  }
  throw new ServiceUnavailableException(`AI request failed: ${lastError}, try again in a minute`);
}

/** First JSON object in a model reply (tolerates ```json fences and text around it). */
export function parseJsonObject(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text)?.[1] ?? text;
  const start = fenced.indexOf('{');
  const end = fenced.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('No JSON object in the AI reply');
  return JSON.parse(fenced.slice(start, end + 1));
}
