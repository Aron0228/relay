/* eslint-disable @typescript-eslint/naming-convention -- Chat Completions protocol fields. */
import {describe, expect, it} from 'vitest';
import {readChatStream, partialAnswer} from '../../../ai/chat-stream';

function response(text: string) {
  const bytes = new TextEncoder().encode(text);
  return new Response(
    new ReadableStream({
      start(controller) {
        for (let index = 0; index < bytes.length; index += 7)
          controller.enqueue(bytes.slice(index, index + 7));
        controller.close();
      },
    }),
    {headers: {'Content-Type': 'text/event-stream'}},
  );
}
const frame = (value: object) => `data: ${JSON.stringify(value)}\r\n\r\n`;
describe('Chat completion streaming', () => {
  it('assembles tool arguments across transport chunks and preserves reported usage', async () => {
    const text =
      frame({
        choices: [
          {
            delta: {
              tool_calls: [
                {
                  index: 0,
                  id: 'foo',
                  function: {name: 'finish', arguments: '{"answer":"Hel'},
                },
              ],
            },
          },
        ],
      }) +
      frame({
        choices: [
          {
            delta: {
              tool_calls: [
                {index: 0, function: {arguments: 'lo\\nbar","sourceIds":[]}'}},
              ],
            },
          },
        ],
      }) +
      frame({
        choices: [],
        usage: {prompt_tokens: 100, completion_tokens: 20, total_tokens: 120},
      }) +
      'data: [DONE]\r\n\r\n';
    const drafts: string[] = [];
    const message = await readChatStream(response(text), async value => {
      drafts.push(
        partialAnswer(value.tool_calls?.[0]?.function.arguments ?? ''),
      );
    });
    expect(drafts).toContain('Hel');
    expect(drafts).toContain('Hello\nbar');
    expect(message.usage?.totalTokens).toBe(120);
    expect(message.tool_calls?.[0].function.name).toBe('finish');
  });
  it('does not accept a truncated or invalid-usage stream as a finished response', async () => {
    await expect(
      readChatStream(response(frame({choices: []})), async () => {}),
    ).rejects.toThrow('before completion');
    await expect(
      readChatStream(
        response(
          frame({
            choices: [],
            usage: {prompt_tokens: -1, completion_tokens: 1, total_tokens: 0},
          }) + 'data: [DONE]\n\n',
        ),
        async () => {},
      ),
    ).rejects.toThrow();
  });
  it('waits for incomplete escapes rather than exposing broken JSON', () => {
    expect(partialAnswer('{"answer":"foo\\')).toBe('foo');
    expect(partialAnswer('{"answer":"foo\\u00')).toBe('foo');
  });
});
