// OpenAI-compatible chat completions over SSE, with tool calls.
import { appendFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

export interface LlmConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  maxTokens?: number;
  temperature?: number;
  /** Provider-specific request fields, e.g. { "thinking": { "type": "enabled" } }. */
  extraBody?: Record<string, unknown>;
  /** Request fields for the retry after a reply ran out of output while reasoning, e.g. { "thinking": { "type": "disabled" } }. */
  retryBody?: Record<string, unknown>;
  timeoutMs?: number;
}

export type ContentPart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };
// Gemini attaches thought signatures to tool calls in extra_content and requires them back.
export interface ToolCall { id: string; type: 'function'; function: { name: string; arguments: string }; extra_content?: unknown }
export interface ToolSpec { type: 'function'; function: { name: string; description: string; parameters: object } }
// Providers with interleaved thinking (Kimi, DeepSeek, GLM) expect the reasoning back with the reply it led to.
export type Message =
  | { role: 'system' | 'user'; content: string | ContentPart[] }
  | { role: 'assistant'; content: string | null; reasoning_content?: string; tool_calls?: ToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };

export interface Completion {
  content: string;
  reasoning: string;
  toolCalls: ToolCall[];
  finishReason: string;
  usage?: Record<string, unknown>;
}

const RETRY_DELAYS_MS = [5_000, 20_000, 60_000];

/** Appends one line per call. Only the messages added since the previous call are logged, so the log stays linear. */
export class CallLog {
  private logged = 0;
  constructor(private readonly file: string) {}

  async write(model: string, messages: Message[], record: Record<string, unknown>) {
    const added = messages.slice(this.logged);
    this.logged = messages.length;
    const promptHash = createHash('sha256').update(JSON.stringify(messages)).digest('hex');
    const line = { timestamp: new Date().toISOString(), model, promptHash, promptChars: JSON.stringify(messages).length, messagesAdded: added, ...record };
    await appendFile(this.file, JSON.stringify(line) + '\n');
  }
}

export async function complete(config: LlmConfig, messages: Message[], tools: ToolSpec[], log?: CallLog, override: Record<string, unknown> = {}): Promise<Completion> {
  const body = {
    model: config.model,
    messages,
    ...(tools.length ? { tools, tool_choice: 'auto' } : {}),
    stream: true,
    max_tokens: config.maxTokens ?? 32768,
    ...(config.temperature === undefined ? {} : { temperature: config.temperature }),
    ...config.extraBody,
    ...override,
  };
  const started = Date.now();
  let lastError: unknown;
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    try {
      const result = await streamOnce(config, body);
      await log?.write(config.model, messages, { success: true, attempt, durationMs: Date.now() - started,
        finishReason: result.finishReason, usage: result.usage, response: { content: result.content, reasoning: result.reasoning, toolCalls: result.toolCalls } });
      return result;
    } catch (error) {
      lastError = error;
      const retryable = !(error instanceof HttpError) || error.status === 429 || error.status >= 500;
      if (!retryable || attempt === RETRY_DELAYS_MS.length) break;
      await new Promise(resolve => setTimeout(resolve, RETRY_DELAYS_MS[attempt]));
    }
  }
  await log?.write(config.model, messages, { success: false, durationMs: Date.now() - started, error: String(lastError) });
  throw lastError;
}

class HttpError extends Error {
  constructor(readonly status: number, body: string) { super(`HTTP ${status}: ${body.slice(0, 2000)}`); }
}

async function streamOnce(config: LlmConfig, body: object): Promise<Completion> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs ?? 30 * 60_000);
  try {
    const response = await fetch(`${config.baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.apiKey}` },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!response.ok || !response.body) throw new HttpError(response.status, await response.text());

    const out: Completion = { content: '', reasoning: '', toolCalls: [], finishReason: '' };
    const decoder = new TextDecoder();
    let buffer = '';
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      buffer += decoder.decode(chunk, { stream: true });
      let newline: number;
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') continue;
        absorb(out, JSON.parse(data));
      }
    }
    if (!out.finishReason) throw new Error('Stream ended without a finish reason');
    return out;
  } finally {
    clearTimeout(timer);
  }
}

function absorb(out: Completion, event: any) {
  if (event.error) throw new Error(`Provider error: ${JSON.stringify(event.error)}`);
  if (event.usage) out.usage = event.usage;
  const choice = event.choices?.[0];
  if (!choice) return;
  const delta = choice.delta ?? {};
  if (typeof delta.content === 'string') out.content += delta.content;
  // DeepSeek and Qwen stream reasoning_content; OpenRouter and vLLM stream reasoning.
  const reasoning = delta.reasoning_content ?? delta.reasoning;
  if (typeof reasoning === 'string') out.reasoning += reasoning;
  for (const part of delta.tool_calls ?? []) {
    const index = part.index ?? out.toolCalls.length;
    const call = out.toolCalls[index] ??= { id: '', type: 'function', function: { name: '', arguments: '' } };
    if (part.id) call.id = part.id;
    if (part.function?.name) call.function.name += part.function.name;
    if (part.function?.arguments) call.function.arguments += part.function.arguments;
    if (part.extra_content) call.extra_content = part.extra_content;
  }
  if (choice.finish_reason) out.finishReason = choice.finish_reason;
}
