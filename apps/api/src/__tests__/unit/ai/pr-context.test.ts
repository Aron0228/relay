import {compactionReply} from './compaction-fixture';
/* eslint-disable @typescript-eslint/naming-convention -- Chat Completions protocol fields. */
import {afterEach, describe, expect, it, vi} from 'vitest';
import {collectPrContext, PrSource} from '../../../ai/pr-context';
import {AiProvider, ChatMessage} from '../../../ai/types';

function call(name: string, args: object): ChatMessage {
  return {
    role: 'assistant',
    content: null,
    tool_calls: [
      {
        id: 'foo',
        type: 'function',
        function: {name, arguments: JSON.stringify(args)},
      },
    ],
    usage: {inputTokens: 100, outputTokens: 20, totalTokens: 120},
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('PR context compaction', () => {
  it('retains citations, can re-read a compacted source and still rejects unread source IDs', async () => {
    vi.stubEnv('AI_COMPACT_THRESHOLD_CHARACTERS', '4000');
    vi.stubEnv('AI_COMPACT_KEEP_TURNS', '1');
    const log = vi.spyOn(console, 'info').mockImplementation(() => {});
    const sources: PrSource[] = ['pr', 'diff', 'foo', 'bar'].map(id => ({
      id,
      url: 'https://example.com/',
      kind: id === 'diff' ? 'diff' : 'issue',
      content: `${'foo '.repeat(1200)}middle-marker-${id}${' bar'.repeat(1200)}`,
      truncated: false,
    }));
    const data = {
      summary: 'foo',
      affectedSurfaces: ['bar'],
      preconditions: ['foo'],
      steps: ['bar'],
      expectedBehavior: 'foo',
      uncertainties: [],
      sourceIds: ['pr', 'diff'],
    };
    const replies = [
      ...['pr', 'diff', 'foo', 'bar', 'pr'].map(id => call('readSource', {id})),
      call('finish', {...data, sourceIds: ['unread']}),
      call('finish', data),
    ];
    const requests: ChatMessage[][] = [];
    const complete = vi
      .fn<AiProvider['complete']>()
      .mockImplementation(async (messages, _tools, _signal, requiredTool) => {
        if (requiredTool === 'summarizeContext') return compactionReply();
        requests.push(structuredClone(messages));
        return replies[requests.length - 1];
      });
    const result = await collectPrContext(
      {model: 'foo', complete},
      sources,
      new AbortController().signal,
    );

    expect(result.data).toEqual(data);
    expect(result.metrics).toMatchObject({
      totalTokens: complete.mock.calls.length * 120,
      reportedRequests: complete.mock.calls.length,
    });
    expect(complete.mock.calls.length).toBeGreaterThan(7);
    expect(requests[4][0]).toEqual(requests[0][0]);
    expect(requests[4][1]).toEqual(requests[0][1]);
    expect(requests[4][2].content).toContain('captured GitHub source excerpts');
    expect(requests[4][2].content).not.toContain('middle-marker-pr');
    expect(
      requests[5].some(
        message =>
          message.role === 'tool' &&
          message.content?.includes('middle-marker-pr'),
      ),
    ).toBe(true);
    expect(
      requests[6].some(message =>
        message.content?.includes('Cite only sources read in this session'),
      ),
    ).toBe(true);
    expect(log).toHaveBeenCalledWith(
      '[PR verification] Context compacted',
      expect.objectContaining({beforeCharacters: expect.any(Number)}),
    );
  });
});
