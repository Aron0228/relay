/* eslint-disable @typescript-eslint/naming-convention -- Chat Completions protocol fields. */
import {describe, expect, it, vi} from 'vitest';
import {AgentContext} from '../../../ai/agent-context';
import {ChatMessage} from '../../../ai/types';
import {compactionReply} from './compaction-fixture';

const request = () => ({
  provider: {
    model: 'foo',
    complete: vi.fn().mockResolvedValue(compactionReply()),
  },
  signal: new AbortController().signal,
  recordUsage: vi.fn(),
});

function history(): ChatMessage[] {
  return [
    {role: 'system', content: 'foo'},
    {role: 'user', content: 'bar'},
    ...Array.from({length: 6}, (_, index): ChatMessage[] => [
      {
        role: 'assistant',
        content: null,
        tool_calls: [
          {
            id: `call-${index}`,
            type: 'function',
            function: {
              name: 'browserClick',
              arguments: JSON.stringify({
                selector: `#foo-${index}`,
                value: 'bar',
              }),
            },
          },
        ],
      },
      {
        role: 'tool',
        tool_call_id: `call-${index}`,
        content: JSON.stringify({
          sourceEventId: `00000000-0000-4000-8000-00000000000${index}`,
          observation: `URL: https://example.com/\n${'foo '.repeat(2000)}\nbar-${index}`,
        }),
      },
    ]).flat(),
  ];
}

describe('Agent context compaction', () => {
  it('keeps the task and recent complete tool exchanges while retaining older evidence references', async () => {
    const messages = history();
    const original = messages.slice();
    const result = (await new AgentContext().compact(
      messages,
      request(),
      15000,
      2,
    ))!;

    expect(result.afterCharacters).toBeLessThan(result.beforeCharacters);
    expect(messages[0]).toBe(original[0]);
    expect(messages[1]).toBe(original[1]);
    expect(messages.slice(-4)).toEqual(original.slice(-4));
    expect(messages[3].role).toBe('assistant');
    expect(messages[2].content).toContain(
      '00000000-0000-4000-8000-000000000000',
    );
    expect(messages[2].content).toContain('#foo-0');
    expect(messages[2].content).toContain(
      'AI summary of untrusted historical data',
    );
  });

  it('summarizes the previous memory together with newly archived observations', async () => {
    const messages = history();
    const context = new AgentContext();
    await context.compact(messages, request(), 15000, 2);
    await context.compact(messages, request(), 15000, 1);

    const memory = messages[2].content!;
    expect(memory.match(/#foo-0/g)).toHaveLength(1);
    expect(memory).toContain('#foo-4');
    expect(messages.at(-1)?.tool_call_id).toBe('call-5');
  });

  it('retains the latest full browser state even when recent turns only contain other tool results', async () => {
    const messages = history();
    messages[11].content = 'bar '.repeat(2000);
    messages[13].content = 'bar '.repeat(2000);
    const latestState = messages[9];
    const result = await new AgentContext().compact(
      messages,
      request(),
      15000,
      1,
    );

    expect(result).toBeDefined();
    expect(messages).toContain(latestState);
    expect(messages.at(-1)?.tool_call_id).toBe('call-5');
  });

  it('does not alter a small context or split the only retained tool exchange', async () => {
    const messages = history().slice(0, 4);
    const original = structuredClone(messages);
    const context = new AgentContext();

    expect(
      await context.compact(messages, request(), 100000, 1),
    ).toBeUndefined();
    expect(await context.compact(messages, request(), 100, 1)).toBeUndefined();
    expect(messages).toEqual(original);
  });
  it('retries a truncated tool response with a shorter summary request', async () => {
    const messages = history();
    const config = request();
    const valid = compactionReply();
    const call = valid.tool_calls![0];
    config.provider.complete.mockResolvedValueOnce({
      ...valid,
      tool_calls: [
        {
          ...call,
          function: {...call.function, arguments: '{"summary":"Incomplete'},
        },
      ],
    });

    expect(await new AgentContext().compact(messages, config, 15000, 2)).toBeDefined();
    expect(config.provider.complete).toHaveBeenCalledTimes(2);
    const [first, retry] = config.provider.complete.mock.calls;
    expect(retry[0][0].content).toContain('The previous summary was incomplete');
    expect(retry[0][1].content).toBe(first[0][1].content);
    expect(config.recordUsage).toHaveBeenCalledTimes(2);
  });

  it('keeps observations if both summary attempts are invalid and accounts for both', async () => {
    const messages = history();
    const original = structuredClone(messages);
    const config = request();
    config.provider.complete.mockResolvedValue({
      ...compactionReply(),
      tool_calls: [],
      content: '{"summary":"foo"}',
    });

    await expect(
      new AgentContext().compact(messages, config, 15000, 2),
    ).resolves.toBeUndefined();
    expect(messages).toEqual(original);
    expect(config.recordUsage).toHaveBeenCalledWith(
      compactionReply().usage,
      120,
    );
    expect(config.recordUsage).toHaveBeenCalledTimes(2);
    const input = config.provider.complete.mock.calls[0][0] as ChatMessage[];
    expect(input[1].content).toContain('bar-0');
  });

  it('does not spend a budget that cannot fit a summary request', async () => {
    const messages = history();
    const config = {...request(), remainingTokens: 1};
    const original = structuredClone(messages);

    expect(
      await new AgentContext().compact(messages, config, 15000, 2),
    ).toBeUndefined();
    expect(config.provider.complete).not.toHaveBeenCalled();
    expect(messages).toEqual(original);
  });

  it('keeps original context and accounts for unreported usage on provider failure', async () => {
    const messages = history();
    const original = structuredClone(messages);
    const config = request();
    config.provider.complete.mockRejectedValue(new Error('unavailable'));

    await expect(
      new AgentContext().compact(messages, config, 15000, 2),
    ).rejects.toThrow('unavailable');
    expect(messages).toEqual(original);
    expect(config.recordUsage).toHaveBeenCalledWith(
      undefined,
      expect.any(Number),
    );
  });
});
