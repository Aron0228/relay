/* eslint-disable @typescript-eslint/naming-convention -- Chat Completions protocol uses snake_case. */
import {describe, expect, it, vi} from 'vitest';
import {planGeneralTest} from '../../../ai/general-testing';
import {AiProvider, ChatMessage} from '../../../ai/types';

const validPlan = {
  summary: 'foo',
  taskCount: 1,
  areas: [
    {
      title: 'bar',
      path: '/',
      features: [{path: '/', label: 'Contact form'}],
      instruction: 'Inspect the visible form',
    },
  ],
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
    {
      surface: [
        {
          path: '/',
          controls: ['- form "Contact form"'],
          links: [{path: '/docs', label: 'Docs'}],
        },
      ],
      knowledge: [{title: 'Use the contact form'}],
    },
    new AbortController().signal,
    3,
  );
}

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
    const correction = complete.mock.calls[1][0].at(-1);
    expect(correction?.content).toContain('title');
    expect(correction?.role).toBe('user');
    expect(complete).toHaveBeenCalledTimes(2);
  });

  it('retries a cut-off finish from the original inventory with more output room', async () => {
    const truncated = response(validPlan);
    truncated.tool_calls![0].function.arguments =
      '{"summary":"this partial plan should be discarded","areas":[';
    truncated.finishReason = 'length';
    const complete = vi
      .fn<AiProvider['complete']>()
      .mockResolvedValueOnce(truncated)
      .mockResolvedValueOnce(response(validPlan));
    const result = await planner(complete);

    expect(result.plan).toEqual(validPlan);
    expect(result.metrics.totalTokens).toBe(240);
    const [initial, retry] = complete.mock.calls;
    expect(retry[0].slice(0, 2)).toEqual(initial[0].slice(0, 2));
    expect(retry[0].map(message => message.role)).toEqual([
      'system',
      'user',
      'user',
    ]);
    expect(retry[0][2].content).toContain('reached its output limit');
    expect(JSON.stringify(retry[0])).not.toContain('this partial plan');
    expect(retry[4]).toBeGreaterThan(initial[4]!);
    expect(complete).toHaveBeenCalledTimes(2);
  });

  it('validates a complete plan returned as fenced JSON in the response text', async () => {
    const complete = vi.fn<AiProvider['complete']>().mockResolvedValue({
      role: 'assistant',
      content: ['```json', JSON.stringify(validPlan), '```'].join('\n'),
    });

    expect((await planner(complete)).plan).toEqual(validPlan);
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it('uses only inspected pages for a bounded plan when both responses hit the output limit', async () => {
    const complete = vi.fn<AiProvider['complete']>().mockResolvedValue({
      role: 'assistant',
      content: null,
      finishReason: 'length',
      usage: {inputTokens: 2000, outputTokens: 6000, totalTokens: 8000},
    });

    const result = await planner(complete);
    expect(result.attempts).toBe(2);
    expect(result.metrics.totalTokens).toBe(16000);
    expect(result.plan.summary).toContain('AI planner reached its output limit');
    expect(result.plan.taskCount).toBe(1);
    expect(result.plan.areas).toEqual([
      expect.objectContaining({
        path: '/',
        features: [{path: '/', label: 'Contact form'}],
        instruction: expect.stringContaining('Inspect the form'),
      }),
    ]);
    expect(complete).toHaveBeenCalledTimes(2);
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

  it('corrects mismatched counts and uses the observed features and knowledge in the planning request', async () => {
    const complete = vi
      .fn<AiProvider['complete']>()
      .mockResolvedValueOnce(response({...validPlan, taskCount: 2}))
      .mockResolvedValueOnce(response(validPlan));
    const result = await planner(complete);

    expect(result.plan.taskCount).toBe(1);
    expect(complete.mock.calls[0][0][1].content).toContain(
      'Use the contact form',
    );
    expect(complete.mock.calls[0][0][1].content).toContain('/docs');
    expect(
      complete.mock.calls[1][0].at(-1)?.content,
    ).toContain('taskCount must match');
  });

  it('rejects duplicate assignments and routes absent from the inventory', async () => {
    const area = validPlan.areas[0];
    const complete = vi
      .fn<AiProvider['complete']>()
      .mockResolvedValueOnce(
        response({
          ...validPlan,
          taskCount: 2,
          areas: [area, {...area, title: 'Duplicate'}],
        }),
      )
      .mockResolvedValueOnce(
        response({
          ...validPlan,
          areas: [
            {
              ...area,
              path: '/unknown',
              features: [{path: '/unknown', label: 'Unknown'}],
            },
          ],
        }),
      );

    await expect(planner(complete)).rejects.toThrow(
      'Every feature path must be in the surface inventory',
    );
    expect(
      complete.mock.calls[1][0].at(-1)?.content,
    ).toContain('Assign each visible feature only once');
  });

  it('does not repeat provider errors as schema correction requests', async () => {
    const complete = vi
      .fn<AiProvider['complete']>()
      .mockRejectedValue(new Error('Provider unavailable'));

    await expect(planner(complete)).rejects.toThrow('Provider unavailable');
    expect(complete).toHaveBeenCalledTimes(1);
  });
});
