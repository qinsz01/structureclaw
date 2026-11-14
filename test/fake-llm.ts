// Shared scripted provider for HTTP integration and browser smoke tests. No real credentials.
import { createServer } from 'node:http';
import type { Message } from '../src/llm.ts';
import { cantilever } from './fixtures.ts';

export const TEST_KEY = 'fake-key-for-web-tests';
type ScriptedReply = { tool: string; args: object } | { answer: string };
export function createFakeLlm(beforeReply?: (messages: Message[], body: Record<string, unknown>, authorization: string | undefined) => Promise<void>,
  reply?: (messages: Message[], body: Record<string, unknown>) => Promise<ScriptedReply>) {
  return createServer(async (request, response) => {
    try {
      let body = '';
      for await (const chunk of request) body += chunk;
      const payload = JSON.parse(body);
      const messages = payload.messages as Message[];
      await beforeReply?.(messages, payload, request.headers.authorization);
      const last = messages.at(-1)!;
      const text = typeof last.content === 'string' ? last.content : '';
      if (text.includes('fail-provider')) {
        response.writeHead(400); response.end(`Provider error containing ${TEST_KEY}`); return;
      }
      response.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const event = (delta: object, finish_reason?: string) => response.write(`data: ${JSON.stringify({ choices: [{ delta, finish_reason }] })}\n\n`);
      const tool = (name: string, args: object) => {
        const argumentsText = JSON.stringify(args);
        const half = Math.floor(argumentsText.length / 2);
        event({ tool_calls: [{ index: 0, id: `call_${name}`, type: 'function', function: { name, arguments: argumentsText.slice(0, half) } }] });
        event({ tool_calls: [{ index: 0, function: { arguments: argumentsText.slice(half) } }] }, 'tool_calls');
      };
      if (reply) {
        const next = await reply(messages, payload);
        if ('tool' in next) tool(next.tool, next.args);
        else event({ content: next.answer }, 'stop');
      } else if (last.role === 'user' && /Solve|Analyze/.test(text)) {
        tool('read_input', { name: text.match(/attachments\/[^\s,]+\.json/)?.[0] ?? 'input.json' });
      } else if (last.role === 'tool') {
        const output = JSON.parse(text);
        if (output.error) event({ content: `Tool failed: ${output.error}` }, 'stop');
        else if (last.tool_call_id === 'call_read_input') tool('write_model', { model: cantilever });
        else if (last.tool_call_id === 'call_write_model') tool('run_analysis', {});
        else if (last.tool_call_id === 'call_run_analysis') tool('query_results', { runId: output.runId, items: [
          { id: 'tip-uz', location: { kind: 'node', id: 'b' }, component: 'uz' },
          { id: 'root-fz', location: { kind: 'node', id: 'a' }, component: 'Fz' },
          { id: 'root-m2', location: { kind: 'member', id: 'e1', positionM: 0 }, component: 'M2' },
        ] });
        else event({ content: JSON.stringify({ message: 'Analysis complete.', runIds: [output.runId], quantities: output.values, derived: [], clarifications: [] }) }, 'stop');
      } else {
        event({ content: text.includes('echo-secret') ? `Echo: ${TEST_KEY}` : 'The previous model and results are still available.' }, 'stop');
      }
      response.end('data: [DONE]\n\n');
    } catch { response.writeHead(400); response.end('Invalid fake-provider request'); }
  });
}
