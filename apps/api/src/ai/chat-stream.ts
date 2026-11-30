/* eslint-disable @typescript-eslint/naming-convention -- Chat Completions protocol fields. */
import {z} from 'zod';
import {ChatMessage, ToolCall} from './types';

const usageSchema = z.object({
  prompt_tokens: z.number().int().nonnegative(),
  completion_tokens: z.number().int().nonnegative(),
  total_tokens: z.number().int().nonnegative(),
});

export async function readChatStream(
  response: Response,
  onDelta: (message: ChatMessage) => Promise<void>,
  signal?: AbortSignal,
): Promise<ChatMessage> {
  if (!response.body)
    throw new Error('The AI provider returned an empty stream');
  const reader = response.body.getReader();
  const abort = () => {
    reader.cancel(signal?.reason).catch(() => {});
  };
  signal?.addEventListener('abort', abort, {once: true});
  const decoder = new TextDecoder();
  const message: ChatMessage = {role: 'assistant', content: null};
  const calls = new Map<number, ToolCall>();
  let buffer = '',
    bytes = 0,
    done = false;

  async function consume(frame: string) {
    const data = frame
      .split('\n')
      .filter(line => line.startsWith('data:'))
      .map(line => line.slice(5).trimStart())
      .join('\n');
    if (!data) return;
    if (data === '[DONE]') {
      done = true;
      return;
    }
    const chunk = JSON.parse(data) as {
      error?: {message?: string};
      choices?: {
        delta?: {
          content?: string;
          tool_calls?: {
            index: number;
            id?: string;
            function?: {name?: string; arguments?: string};
          }[];
        };
      }[];
      usage?: {
        prompt_tokens: number;
        completion_tokens: number;
        total_tokens: number;
      };
    };
    if (chunk.error)
      throw new Error(chunk.error.message ?? 'AI streaming request failed');
    for (const choice of chunk.choices ?? []) {
      if (choice.delta?.content)
        message.content = (message.content ?? '') + choice.delta.content;
      for (const delta of choice.delta?.tool_calls ?? []) {
        const call = calls.get(delta.index) ?? {
          id: '',
          type: 'function',
          function: {name: '', arguments: ''},
        };
        if (delta.id) call.id = delta.id;
        if (delta.function?.name) call.function.name += delta.function.name;
        if (delta.function?.arguments)
          call.function.arguments += delta.function.arguments;
        calls.set(delta.index, call);
      }
    }
    message.tool_calls = [...calls.values()];
    if (chunk.usage) {
      const usage = usageSchema.parse(chunk.usage);
      message.usage = {
        inputTokens: usage.prompt_tokens,
        outputTokens: usage.completion_tokens,
        totalTokens: usage.total_tokens,
      };
    }
    await onDelta(message);
  }

  try {
    while (!done) {
      signal?.throwIfAborted();
      const part = await reader.read();
      signal?.throwIfAborted();
      if (part.done) {
        buffer += decoder.decode();
        break;
      }
      bytes += part.value.length;
      if (bytes > 2_000_000)
        throw new Error('AI stream exceeded the response size limit');
      buffer = (buffer + decoder.decode(part.value, {stream: true})).replace(
        /\r\n/g,
        '\n',
      );
      let boundary: number;
      while ((boundary = buffer.indexOf('\n\n')) >= 0) {
        const frame = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        await consume(frame);
      }
    }
    if (buffer.trim() && !done) await consume(buffer);
    if (!done)
      throw new Error('The AI provider stream ended before completion');
    return message;
  } finally {
    signal?.removeEventListener('abort', abort);
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export function partialAnswer(argumentsText: string): string {
  const match = /"answer"\s*:\s*"/.exec(argumentsText);
  if (!match) return '';
  let raw = '',
    escaped = false;
  for (const character of argumentsText.slice(match.index + match[0].length)) {
    if (character === '"' && !escaped) break;
    raw += character;
    if (character === '\\' && !escaped) escaped = true;
    else escaped = false;
  }
  // A chunk may stop in the middle of a JSON escape or Unicode code point.
  for (let trim = 0; trim <= Math.min(6, raw.length); trim++) {
    try {
      return JSON.parse(`"${raw.slice(0, raw.length - trim)}"`) as string;
    } catch {
      /* Wait for the rest of the escape. */
    }
  }
  return '';
}
