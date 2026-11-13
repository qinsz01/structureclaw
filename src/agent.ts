// The agent: one loop of model calls and tool calls per user turn.
import { createHash } from 'node:crypto';
import { complete, type ContentPart, type LlmConfig } from './llm.ts';
import { toolSpecs, runTool } from './tools.ts';
import { checkAnswer, parseAnswerJson, type AnswerCheck } from './evidence.ts';
import type { Session } from './session.ts';

export interface TurnResult { answer: string; check: AnswerCheck; llmCalls: number; toolCalls: number; budgetExhausted: boolean }
export type TurnEvent = { type: 'model_start'; call: number }
  | { type: 'thought'; call: number; reasoning: string; text: string }
  | { type: 'tool_start' | 'tool_end'; name: string; callId: string };

const CONTEXT_CHARS = 400_000;
const IMAGE_CHARS = 10_000;

export async function runTurn(session: Session, llm: LlmConfig, userText: string, maxCalls = 30, onEvent?: (event: TurnEvent) => void): Promise<TurnResult> {
  session.addUserText(userText);
  let llmCalls = 0;
  let toolCalls = 0;
  let evidenceRetry = false;
  let retrying = false;
  while (llmCalls < maxCalls) {
    onEvent?.({ type: 'model_start', call: llmCalls + 1 });
    const reply = await complete(llm, session.messages, toolSpecs(session.disabled, session.variant), session.log, retrying ? llm.retryBody : undefined);
    retrying = false;
    llmCalls++;
    reply.toolCalls.forEach((call, index) => { call.id ||= `call_${llmCalls}_${index}`; });
    session.messages.push({ role: 'assistant', content: reply.content || null, ...(reply.toolCalls.length ? { tool_calls: reply.toolCalls } : {}) });
    // Text beside tool calls is a working note; text without them is the answer, shown on its own.
    const note = reply.toolCalls.length ? reply.content : '';
    if (reply.reasoning || note) onEvent?.({ type: 'thought', call: llmCalls, reasoning: reply.reasoning, text: note });

    if (!reply.toolCalls.length) {
      if (reply.finishReason === 'length' || !reply.content.trim()) {
        // Reasoning that fills the output limit sends nothing. The retry asks for one concrete step,
        // and uses the configured retry fields, which can switch reasoning off for that one call.
        retrying = reply.finishReason === 'length';
        session.messages.push({ role: 'user', content: retrying
          ? 'Your previous reply ran out of output space while you were still reasoning, so nothing was sent. Do not re-derive everything: take the next concrete step now as a tool call.' + (session.disabled.has('scripting') ? '' : ' A longer computation can go into a run_python script.')
          : 'Your reply was empty. Continue the task.' });
        continue;
      }
      const check = session.variant === 'codegen' || session.disabled.has('evidence') ? undefined : checkAnswer(reply.content, session.queries, [...session.runs.keys()], session.sources);
      if (check && (check.unbound.length || check.relabelled.length || check.unknownRunIds.length || check.unusedRunIds.length) && !evidenceRetry) {
        evidenceRetry = true;
        session.messages.push({ role: 'user', content: 'Evidence check before your answer is accepted. '
          + (check.unbound.length ? `These quantities match no value returned by query_results: ${check.unbound.join(', ')}. ` : '')
          + (check.relabelled.length ? `These quantities carry a different ID than the query that produced them: ${check.relabelled.map(item => `${item.reported} (queried as ${item.queried})`).join(', ')}. ` : '')
          + (check.unknownRunIds.length ? `These runIds do not exist: ${check.unknownRunIds.join(', ')}. ` : '')
          + (check.unusedRunIds.length ? `None of the reported quantities came from these runIds: ${check.unusedRunIds.join(', ')}. List only the runs your reported values come from, such as the run of the final model, unless the task asks for others. ` : '')
          + 'Query or correct them, then give the final answer again in the required format.' });
        continue;
      }
      return finish(session, reply.content, llmCalls, toolCalls, false);
    }

    const images: string[] = [];
    for (const call of reply.toolCalls) {
      onEvent?.({ type: 'tool_start', name: call.function.name, callId: call.id });
      const output = await runTool(call.function.name, call.function.arguments, session);
      toolCalls++;
      session.messages.push({ role: 'tool', tool_call_id: call.id, content: output.text });
      images.push(...output.images ?? []);
      onEvent?.({ type: 'tool_end', name: call.function.name, callId: call.id });
    }
    if (images.length) {
      const parts: ContentPart[] = [{ type: 'text', text: 'Images requested with read_input:' }, ...images.map(url => ({ type: 'image_url' as const, image_url: { url } }))];
      session.messages.push({ role: 'user', content: parts });
    }
    elideOldOutputs(session);
    session.saveTranscript();
  }
  session.messages.push({ role: 'user', content: 'The call budget for this turn is used up. Give your final answer now from the results you already have.' });
  onEvent?.({ type: 'model_start', call: llmCalls + 1 });
  const reply = await complete(llm, session.messages, [], session.log);
  session.messages.push({ role: 'assistant', content: reply.content });
  if (reply.reasoning) onEvent?.({ type: 'thought', call: llmCalls + 1, reasoning: reply.reasoning, text: '' });
  return finish(session, reply.content, llmCalls + 1, toolCalls, true);
}

function finish(session: Session, answer: string, llmCalls: number, toolCalls: number, budgetExhausted: boolean): TurnResult {
  const reported = session.variant === 'codegen' ? parseAnswerJson(answer) : undefined;
  const check: AnswerCheck = session.variant === 'codegen'
    ? { ...checkAnswer('', [], [], []), format: reported ? 'json' : 'text', quantities: Array.isArray(reported?.quantities) ? reported.quantities.length : 0 }
    : checkAnswer(answer, session.queries, [...session.runs.keys()], session.sources);
  session.ledger.add('answer', { sha256: createHash('sha256').update(answer).digest('hex'), chars: answer.length, check, llmCalls, toolCalls, budgetExhausted });
  session.saveTranscript();
  return { answer, check, llmCalls, toolCalls, budgetExhausted };
}

/**
 * Keeps the prompt bounded: old bulky tool outputs, full-model arguments and images are replaced by a stub.
 * An image counts as IMAGE_CHARS, about what it costs in tokens, not as the length of its base64 text.
 */
export function elideOldOutputs(session: Pick<Session, 'messages'>) {
  const messages = session.messages;
  let images = 0;
  const textChars = JSON.stringify(messages, (key, value) => key === 'image_url' ? (images++, undefined) : value).length;
  if (textChars + images * IMAGE_CHARS < CONTEXT_CHARS) return;
  const keepFrom = messages.length - 8;
  messages.forEach((message, index) => {
    if (index >= keepFrom) return;
    if (message.role === 'tool' && message.content.length > 2000) {
      message.content = '{"elided":"Older tool output removed to save context; call the tool again if you need it."}';
    }
    if (message.role === 'user' && Array.isArray(message.content) && message.content.some(part => part.type === 'image_url')) {
      message.content = 'Older images removed to save context; read them again with read_input if you need them.';
    }
    if (message.role === 'assistant') {
      for (const call of message.tool_calls ?? []) {
        if (call.function.arguments.length > 4000) call.function.arguments = '{"elided":true}';
      }
    }
  });
}
