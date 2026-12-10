import {randomUUID} from 'node:crypto';
import {KnowledgeRequest} from '../ai/knowledge-tools';
import {BrowserAgent} from '../ai/browser-agent';
import {
  GENERAL_PLAN_PROMPT_VERSION,
  planGeneralTest,
} from '../ai/general-testing';
import type {AgentInput, AgentResult} from '../ai/types';
import {OpenAiCompatibleProvider} from '../ai/openai-compatible.provider';
import {mkdir} from 'node:fs/promises';
import {PlaywrightInterface} from './playwright.interface';
import {
  WorkerCommand,
  WorkerInput,
  WorkerMessage,
  WorkerResult,
  WORKER_SCRIPT,
} from './protocol';
import {exampleTodo} from './scripts/example-todo';

let browser: PlaywrightInterface | undefined;
let cancelled = false;
let started = false;
let leaseWatchdog: ReturnType<typeof setTimeout> | undefined;
const cancellation = new AbortController();
const knowledgeRequests = new Map<
  string,
  {resolve: (value: unknown) => void; reject: (error: Error) => void}
>();

async function knowledgeRequest(request: KnowledgeRequest): Promise<unknown> {
  const requestId = randomUUID();

  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      knowledgeRequests.delete(requestId);
      reject(new Error('Knowledge request timed out'));
    }, 10000);

    knowledgeRequests.set(requestId, {
      resolve: value => {
        clearTimeout(timeout);
        resolve(value);
      },
      reject: error => {
        clearTimeout(timeout);
        reject(error);
      },
    });
    emit({type: 'knowledge-request', requestId, request});
  });
}

function heartbeat(deadline: number): void {
  clearTimeout(leaseWatchdog);
  leaseWatchdog = setTimeout(
    () => process.exit(1),
    Math.max(0, deadline - Date.now()),
  );
}

function emit(message: WorkerMessage): void {
  if (process.connected) {
    process.send?.(message);
  }
}

async function cancel(): Promise<void> {
  cancelled = true;
  cancellation.abort();

  await browser?.cancel();
}

async function plan(
  plannerBrowser: PlaywrightInterface,
  agentInput: AgentInput,
  knowledgeEnabled: boolean,
): Promise<AgentResult> {
  const {maxAreas, maxPages} = agentInput.generalPlanning!;
  const signal = cancellation.signal;
  const progress = (text: string) =>
    emit({
      type: 'event',
      event: 'agent.activity',
      payload: {kind: 'message', text},
    });
  progress(
    `Inspecting up to ${maxPages} pages to identify visible features and navigation.`,
  );
  const surface = await plannerBrowser.inspectSurface(
    agentInput.targetUrl,
    maxPages,
    signal,
  );
  progress(
    `Building the test plan from ${surface.length} inspected ${surface.length === 1 ? 'page' : 'pages'}.`,
  );
  const query = surface
    .flatMap(page => [
      page.path,
      ...page.links.map(link => link.label),
      ...page.controls,
    ])
    .join(' ')
    .slice(0, 500);
  let knowledge: unknown;
  const patches = new Map<
    string,
    {path: string; title: string; hypothesis: string}
  >();
  if (knowledgeEnabled) {
    try {
      const known = (await knowledgeRequest({
        operation: 'search',
        input: {query},
      })) as {
        records: {
          scopePath: string;
          title: string;
          content: string;
          verificationStatus: string;
          stale: boolean;
          referenceOnly: boolean;
        }[];
      };
      knowledge = known.records.slice(0, 6).map(record => ({
        path: record.scopePath,
        title: record.title,
        content: record.content.slice(0, 350),
        status: record.verificationStatus,
        stale: record.stale,
        referenceOnly: record.referenceOnly,
      }));
      for (const page of surface) {
        signal.throwIfAborted();
        const currentUrl = new URL(page.path, agentInput.targetUrl).href;
        const found = (await knowledgeRequest({
          operation: 'patches',
          input: {query, currentUrl},
        })) as {
          patches: {
            id: string;
            scopePath: string;
            proposal: {title: string; content: string};
          }[];
        };
        for (const patch of found.patches.slice(0, 2)) {
          patches.set(patch.id, {
            path: patch.scopePath,
            title: patch.proposal.title,
            hypothesis: patch.proposal.content.slice(0, 300),
          });
        }
      }
    } catch (error) {
      signal.throwIfAborted();
      emit({
        type: 'event',
        event: 'agent.knowledge_unavailable',
        payload: {
          error: (error as Error).message,
        },
      });
    }
  }

  const provider = new OpenAiCompatibleProvider();
  const result = await planGeneralTest(
    provider,
    agentInput.targetUrl,
    agentInput.prompt,
    {surface, knowledge, patches: [...patches.values()]},
    signal,
    maxAreas,
  );
  progress(result.plan.summary);
  return {
    verdict: 'passed',
    summary: result.plan.summary,
    confidence: 0,
    steps: [],
    observations: surface.map(page => page.path),
    stopReason: 'finished',
    turns: result.attempts,
    toolCalls: surface.length,
    tokenUsage: result.metrics,
    model: provider.model,
    promptVersion: GENERAL_PLAN_PROMPT_VERSION,
    generalPlan: result.plan,
  };
}

async function execute(input: WorkerInput): Promise<void> {
  const result: WorkerResult = {status: 'completed'};

  try {
    await mkdir(input.videoDirectory, {recursive: true});
    browser = new PlaywrightInterface(input, emit);
    await browser.start();

    if (cancelled) {
      throw new Error('Run cancelled');
    }

    if (input.scriptName === WORKER_SCRIPT.Agent) {
      if (!input.agentInput) {
        throw new Error('Agent input is required');
      }

      if (input.agentInput.generalPlanning) {
        result.agentResult = await plan(
          browser,
          input.agentInput,
          input.knowledgeEnabled === true,
        );
      } else {
        const agent = new BrowserAgent(
          new OpenAiCompatibleProvider(),
          browser,
          (event, payload) => emit({type: 'event', event, payload}),
          input.knowledgeEnabled ? knowledgeRequest : undefined,
        );
        result.agentResult = await agent.run(
          input.agentInput,
          cancellation.signal,
        );
      }

      if (
        ['provider_error', 'browser_error', 'timeout'].includes(
          result.agentResult.stopReason,
        )
      ) {
        result.status = 'failed';
        result.error = result.agentResult.summary;
      }
    } else if (input.scriptName === WORKER_SCRIPT.ExampleTodo) {
      await exampleTodo(browser, input.exampleUrl);
    } else {
      throw new Error('Unknown worker script');
    }
  } catch (error) {
    result.status = cancelled ? 'cancelled' : 'failed';
    result.error = cancelled ? undefined : (error as Error).message;
  } finally {
    try {
      result.videoFile = await browser?.close();
    } catch (error) {
      result.status = cancelled ? 'cancelled' : 'failed';
      result.error = (error as Error).message;
    }
  }

  if (cancelled) {
    result.status = 'cancelled';
  }

  if (process.connected) {
    await new Promise<void>((resolve, reject) => {
      process.send?.({type: 'result', result} satisfies WorkerMessage, error =>
        error ? reject(error) : resolve(),
      );
    });
  }

  process.exit(0);
}

process.on('message', (command: WorkerCommand) => {
  if (command.type === 'knowledge-result') {
    const pending = knowledgeRequests.get(command.requestId);
    knowledgeRequests.delete(command.requestId);

    if (command.error) pending?.reject(new Error(command.error));
    else pending?.resolve(command.value);
  } else if (command.type === 'heartbeat') {
    heartbeat(command.deadline);
  } else if (command.type === 'cancel') {
    cancel().catch(() => {});
  } else if (!started) {
    started = true;

    if (command.input.leaseDeadline) {
      heartbeat(command.input.leaseDeadline);
    }

    execute(command.input).catch(error => {
      console.error(error);
      process.exit(1);
    });
  }
});

process.on('SIGTERM', () => {
  cancel().catch(() => {});
});
process.on('SIGINT', () => {
  cancel().catch(() => {});
});
process.on('disconnect', () => {
  setTimeout(() => process.exit(1), 5000).unref();
  cancel().then(
    () => {
      if (!started) {
        process.exit(1);
      }
    },
    () => process.exit(1),
  );
});
