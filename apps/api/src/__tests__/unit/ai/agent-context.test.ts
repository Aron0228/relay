/* eslint-disable @typescript-eslint/naming-convention -- Chat Completions protocol fields. */
import {describe, expect, it} from 'vitest';
import {AgentContext} from '../../../ai/agent-context';
import {ChatMessage} from '../../../ai/types';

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
  it('keeps the task and recent complete tool exchanges while retaining older evidence and arguments', () => {
    const messages = history();
    const original = messages.slice();
    const result = new AgentContext().compact(messages, 15000, 2)!;

    expect(result.afterCharacters).toBeLessThan(result.beforeCharacters);
    expect(messages[0]).toBe(original[0]);
    expect(messages[1]).toBe(original[1]);
    expect(messages.slice(-4)).toEqual(original.slice(-4));
    expect(messages[3].role).toBe('assistant');
    expect(messages[2].content).toContain(
      '00000000-0000-4000-8000-000000000000',
    );
    expect(messages[2].content).toContain('#foo-0');
    expect(messages[2].content).toContain('not complete snapshots');
  });

  it('accumulates older history without summarizing the previous memory again', () => {
    const messages = history();
    const context = new AgentContext();
    context.compact(messages, 15000, 2);
    context.compact(messages, 15000, 1);

    const memory = messages[2].content!;
    expect(memory.match(/#foo-0/g)).toHaveLength(1);
    expect(memory).toContain('#foo-4');
    expect(messages.at(-1)?.tool_call_id).toBe('call-5');
  });

  it('retains the latest full browser state even when recent turns only contain other tool results', () => {
    const messages = history();
    messages[11].content = 'bar '.repeat(2000);
    messages[13].content = 'bar '.repeat(2000);
    const latestState = messages[9];
    const result = new AgentContext().compact(messages, 15000, 1);

    expect(result).toBeDefined();
    expect(messages).toContain(latestState);
    expect(messages.at(-1)?.tool_call_id).toBe('call-5');
  });

  it('does not alter a small context or split the only retained tool exchange', () => {
    const messages = history().slice(0, 4);
    const original = structuredClone(messages);
    const context = new AgentContext();

    expect(context.compact(messages, 100000, 1)).toBeUndefined();
    expect(context.compact(messages, 100, 1)).toBeUndefined();
    expect(messages).toEqual(original);
  });
});
