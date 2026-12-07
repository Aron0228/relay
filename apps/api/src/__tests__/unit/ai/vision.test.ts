/* eslint-disable @typescript-eslint/naming-convention -- Chat Completions protocol fields. */
import {afterEach, expect, it, vi} from 'vitest';
import {BrowserTools} from '../../../ai/browser-tools';
import {BrowserAgent} from '../../../ai/browser-agent';
import {PlaywrightInterface} from '../../../workers/playwright.interface';
import {AiProvider, ChatMessage} from '../../../ai/types';

const args = {
  question: 'Is the button clipped?',
  ariaContext: 'The page has a button named foo.',
};
const image = {
  url: 'data:image/jpeg;base64,Zm9v',
  detail: 'high' as const,
  file: 'foo/screenshots/bar.jpg',
  pageUrl: 'https://academybugs.com/',
};
afterEach(() => vi.unstubAllEnvs());

it('blocks disabled screenshots and enforces the capture limit even for direct tool calls', async () => {
  const captureScreenshot = vi.fn().mockResolvedValue(image);
  const browser = {captureScreenshot} as unknown as PlaywrightInterface;
  vi.stubEnv('AI_VISION_ENABLED', 'false');
  await expect(
    new BrowserTools(browser, []).execute(
      'browserScreenshot',
      JSON.stringify(args),
    ),
  ).rejects.toThrow('disabled');
  expect(captureScreenshot).not.toHaveBeenCalled();

  vi.stubEnv('AI_VISION_ENABLED', 'true');
  vi.stubEnv('AI_MAX_SCREENSHOTS_PER_RUN', '1');
  const tools = new BrowserTools(browser, []);
  await expect(tools.execute('browserScreenshot', '{}')).rejects.toThrow();
  const result = await tools.execute('browserScreenshot', JSON.stringify(args));
  expect(result.sourceEventId).toBeTruthy();
  expect(result.screenshot?.url).toBe(image.url);
  expect(tools.canScreenshot()).toBe(false);
  await expect(
    tools.execute('browserScreenshot', JSON.stringify(args)),
  ).rejects.toThrow('limit');
  expect(captureScreenshot).toHaveBeenCalledTimes(1);
});

it('sends visual evidence once, removes exhausted tools and keeps base64 out of events', async () => {
  vi.stubEnv('AI_VISION_ENABLED', 'true');
  vi.stubEnv('AI_MAX_SCREENSHOTS_PER_RUN', '1');
  const browser = {
    navigate: vi.fn(),
    observe: vi
      .fn()
      .mockResolvedValue('URL: https://academybugs.com/\nbutton foo'),
    captureScreenshot: vi.fn().mockResolvedValue(image),
  } as unknown as PlaywrightInterface;
  const emit = vi.fn();
  let turn = 0;
  const complete: AiProvider['complete'] = async (messages, tools) => {
    turn++;
    const names = tools.map(tool => tool.function.name);
    if (turn === 1) expect(names).toContain('browserScreenshot');
    else expect(names).not.toContain('browserScreenshot');
    expect(messages.flatMap(message => message.images ?? [])).toHaveLength(
      turn === 2 ? 1 : 0,
    );
    const name =
      turn === 1
        ? 'browserScreenshot'
        : turn === 2
          ? 'browserSnapshot'
          : 'finish';
    return {
      role: 'assistant',
      content: null,
      tool_calls: [
        {
          id: `foo${turn}`,
          type: 'function',
          function: {
            name,
            arguments: JSON.stringify(
              turn === 1
                ? args
                : turn === 2
                  ? {}
                  : {
                      verdict: 'inconclusive',
                      summary: 'foo',
                      confidence: 0,
                      steps: [],
                      observations: [],
                    },
            ),
          },
        },
      ],
    } as ChatMessage;
  };
  const result = await new BrowserAgent(
    {model: 'foo', complete},
    browser,
    emit,
  ).run(
    {prompt: 'Inspect the form', targetUrl: 'https://academybugs.com/'},
    new AbortController().signal,
  );

  expect(result.stopReason).toBe('finished');
  expect(turn).toBe(3);
  expect(JSON.stringify(emit.mock.calls)).not.toContain('data:image');
  expect(emit).toHaveBeenCalledWith(
    'agent.evidence',
    expect.objectContaining({screenshotFile: image.file}),
  );
});

it.each([
  {finishFirst: false, reproduction: false},
  {finishFirst: true, reproduction: false},
  {finishFirst: false, reproduction: true},
  {finishFirst: true, reproduction: true},
])(
  'rejects a premature finish regardless of tool order: %j',
  async ({finishFirst, reproduction}) => {
    vi.stubEnv('AI_VISION_ENABLED', 'true');
    const browser = {
      navigate: vi.fn(),
      observe: vi
        .fn()
        .mockResolvedValue('URL: https://academybugs.com/\nbutton foo'),
      captureScreenshot: vi.fn().mockResolvedValue(image),
    } as unknown as PlaywrightInterface;
    const emit = vi.fn();
    const tool = (id: string, name: string, parameters: object) => ({
      id,
      type: 'function' as const,
      function: {name, arguments: JSON.stringify(parameters)},
    });
    let turn = 0;
    const complete: AiProvider['complete'] = async messages => {
      turn++;
      if (turn === 1) {
        const calls = [
          tool('screenshot', 'browserScreenshot', args),
          tool('premature', 'finish', {
            verdict: 'passed',
            summary: 'premature',
            confidence: 1,
            steps: [],
            observations: [],
          }),
        ];
        return {
          role: 'assistant',
          content: null,
          tool_calls: finishFirst ? calls.reverse() : calls,
        };
      }

      expect(turn).toBe(2);
      expect(messages.flatMap(message => message.images ?? [])).toHaveLength(1);
      expect(
        messages.find(message => message.tool_call_id === 'premature')?.content,
      ).toContain('Do not combine finish');
      const evidence = JSON.parse(
        messages.find(message => message.tool_call_id === 'screenshot')!
          .content!,
      );
      const conclusion = reproduction
        ? {
            verdict: 'reproduced',
            summary: 'observed',
            confidence: 0.8,
            preconditions: [],
            expectedBehavior: 'Button fits',
            actualBehavior: 'Button clipped',
            sourceEventIds: [evidence.sourceEventId],
            steps: [
              {
                action: 'Inspect the captured button',
                expectedBehavior: 'Button fits',
                actualBehavior: 'Button clipped',
                sourceEventIds: [evidence.sourceEventId],
              },
            ],
          }
        : {
            verdict: 'passed',
            summary: 'observed',
            confidence: 0.8,
            steps: ['Inspect the captured button'],
            observations: ['Button fits'],
          };
      return {
        role: 'assistant',
        content: null,
        tool_calls: [tool('final', 'finish', conclusion)],
      };
    };
    const result = await new BrowserAgent(
      {model: 'foo', complete},
      browser,
      emit,
    ).run(
      {
        prompt: 'Inspect the button',
        targetUrl: 'https://academybugs.com/',
        ...(reproduction
          ? {
              reproduction: {
                issue: {
                  id: 'foo',
                  number: 1,
                  url: 'https://example.com/issue/1',
                  title: 'foo',
                  body: 'bar',
                },
                environment: {
                  id: 'foo',
                  name: 'foo',
                  baseUrl: 'https://academybugs.com/',
                },
                expectedBehavior: null,
                reportedBehavior: null,
              },
            }
          : {}),
      },
      new AbortController().signal,
    );

    expect(turn).toBe(2);
    expect(result.stopReason).toBe('finished');
    expect(result.summary).toBe('observed');
    expect(result.failedToolCalls).toBe(1);
    expect(browser.captureScreenshot).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledWith(
      'agent.tool_failed',
      expect.objectContaining({callId: 'premature'}),
    );
  },
);
