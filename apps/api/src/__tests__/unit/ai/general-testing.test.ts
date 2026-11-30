import {compactionReply} from './compaction-fixture';
/* eslint-disable @typescript-eslint/naming-convention -- Chat Completions protocol uses snake_case. */
import {afterEach, describe, expect, it, vi} from 'vitest';
import {planGeneralTest} from '../../../ai/general-testing';
import {AiProvider, ChatMessage} from '../../../ai/types';

const validPlan = {
  summary: 'foo',
  areas: [{title: 'bar', path: '/', instruction: 'Inspect the visible form'}],
};
function response(plan: object): ChatMessage {
  return {
    role: 'assistant',
    content: null,
    tool_calls: [
      {
        id: 'foo',
        type: 'function',
        function: {name: 'finish', arguments: JSON.stringify(plan)},
      },
    ],
    usage: {inputTokens: 100, outputTokens: 20, totalTokens: 120},
  };
}
function planner(complete: AiProvider['complete']) {
  return planGeneralTest(
    {model: 'foo', complete},
    'https://example.com/',
    'Inspect the form',
    [],
    new AbortController().signal,
    3,
  );
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('General test planning', () => {
  it('corrects an invalid goal field and full URL, and counts both responses', async () => {
    const complete = vi
      .fn<AiProvider['complete']>()
      .mockResolvedValueOnce(
        response({
          summary: 'foo',
          areas: [{goal: 'bar', path: 'https://example.com/'}],
        }),
      )
      .mockResolvedValueOnce(response(validPlan));
    const result = await planner(complete);

    expect(result.plan).toEqual(validPlan);
    expect(result.attempts).toBe(2);
    expect(result.metrics).toMatchObject({
      totalTokens: 240,
      reportedRequests: 2,
    });
    const correction = complete.mock.calls[1][0].find(
      message => message.role === 'tool',
    );
    expect(correction?.content).toContain('title');
    expect(correction?.tool_call_id).toBe('foo');
    expect(complete).toHaveBeenCalledTimes(2);
  });

  it('compacts a rejected planner response while preserving the original task and correction feedback', async () => {
    vi.stubEnv('AI_COMPACT_THRESHOLD_CHARACTERS', '4000');
    const log = vi.spyOn(console, 'info').mockImplementation(() => {});
    const requests: ChatMessage[][] = [];
    const replies = [
      response({
        summary: 'foo '.repeat(2000),
        areas: [{goal: 'bar', path: 'https://example.com/'}],
      }),
      response(validPlan),
    ];
    const complete = vi
      .fn<AiProvider['complete']>()
      .mockImplementation(async (messages, _tools, _signal, requiredTool) => {
        if (requiredTool === 'summarizeContext') return compactionReply();
        requests.push(structuredClone(messages));
        return replies[requests.length - 1];
      });
    const result = await planner(complete);

    expect(result.plan).toEqual(validPlan);
    expect(result.metrics.totalTokens).toBe(360);
    expect(requests[1][0]).toEqual(requests[0][0]);
    expect(requests[1][1]).toEqual(requests[0][1]);
    expect(requests[1][2].content).toContain('rejected proposals');
    expect(requests[1][2].content).toContain('Correct the JSON structure');
    expect(log).toHaveBeenCalledWith(
      '[General testing] Planning context compacted',
      expect.objectContaining({attempt: 2}),
    );
    expect(complete).toHaveBeenCalledTimes(3);
  });

  it('keeps invalid plans out of execution after the bounded correction attempt', async () => {
    const complete = vi.fn<AiProvider['complete']>().mockResolvedValue(
      response({
        summary: 'foo',
        areas: [{goal: 'bar', path: '//other.example/'}],
      }),
    );

    await expect(planner(complete)).rejects.toThrow(
      'could not produce a valid test plan after 2 responses',
    );
    expect(complete).toHaveBeenCalledTimes(2);
  });

  it('does not repeat provider errors as schema correction requests', async () => {
    const complete = vi
      .fn<AiProvider['complete']>()
      .mockRejectedValue(new Error('Provider unavailable'));

    await expect(planner(complete)).rejects.toThrow('Provider unavailable');
    expect(complete).toHaveBeenCalledTimes(1);
  });
});
