import {BindingScope, inject, lifeCycleObserver, service} from '@loopback/core';
import {IsolationLevel, repository, Transaction} from '@loopback/repository';
import {HttpErrors} from '@loopback/rest';
import {createHash, randomBytes, randomUUID} from 'node:crypto';
import {AgentInput, AgentResult} from '../ai/types';
import {
  GeneralArea,
  planGeneralTest,
  GENERAL_PLAN_TOKEN_BUDGET,
  GENERAL_PLAN_PROMPT_VERSION,
} from '../ai/general-testing';
import {OpenAiCompatibleProvider} from '../ai/openai-compatible.provider';
import {Task, RUN_STAGE, RUN_RESULT_TYPE, IssueCandidate} from '../models';
import {
  TaskRepository,
  RunRepository,
  RunResultRepository,
  RunEventRepository,
  IssueCandidateRepository,
  KnowledgePatchRepository,
} from '../repositories';
import {IamAuthorizationService} from './iam-authorization.service';
import {IssueCandidateService} from './issue-candidate.service';
import {GithubConnectionService} from './github-connection.service';
import {
  WorkerService,
  WORKER_SERVICE_OPTIONS_BINDING_KEY,
  WorkerServiceOptions,
} from './worker.service';
import {IAM_ACTION} from '../authorization';

export const GENERAL_TESTING_SERVICE_BINDING_KEY =
  'services.GeneralTestingService';

@lifeCycleObserver('general-testing', {scope: BindingScope.SINGLETON})
export class GeneralTestingService {
  private timer?: ReturnType<typeof setInterval>;
  private pending?: Promise<void>;
  private stopping = false;
  private planning = new Set<AbortController>();

  constructor(
    @repository(TaskRepository) private tasks: TaskRepository,
    @repository(RunRepository) private runs: RunRepository,
    @repository(RunResultRepository) private results: RunResultRepository,
    @repository(RunEventRepository) private events: RunEventRepository,
    @repository(IssueCandidateRepository)
    private candidates: IssueCandidateRepository,
    @repository(KnowledgePatchRepository)
    private patches: KnowledgePatchRepository,
    @service(IamAuthorizationService)
    private authorization: IamAuthorizationService,
    @service(IssueCandidateService)
    private candidateFlow: IssueCandidateService,
    @service(GithubConnectionService)
    private connections: GithubConnectionService,
    @service(WorkerService) private workers: WorkerService,
    @inject(WORKER_SERVICE_OPTIONS_BINDING_KEY, {optional: true})
    private options: WorkerServiceOptions = {},
  ) {}

  start() {
    if (
      this.options.enabled === false ||
      process.env.GENERAL_TESTING_ENABLED === 'false' ||
      process.env.NODE_ENV === 'test'
    )
      return;
    const tick = () => {
      this.pending ??= this.tick()
        .catch(error =>
          console.error(
            'General testing recovery failed',
            (error as Error).message,
          ),
        )
        .finally(() => {
          this.pending = undefined;
        });
    };
    this.timer = setInterval(tick, 2000);
    this.timer.unref();
    tick();
  }

  async stop() {
    this.stopping = true;
    clearInterval(this.timer);
    for (const controller of this.planning) controller.abort();
    await this.pending;
  }

  async list(workspaceId: string, userId: string) {
    await this.authorization.workspace(
      workspaceId,
      userId,
      IAM_ACTION.GeneralTestRead,
    );
    return this.tasks.find({
      where: {workspaceId, kind: 'general_testing'},
      order: ['createdAt DESC', 'id DESC'],
      limit: 50,
    });
  }

  async detail(workspaceId: string, id: string, userId: string) {
    await this.authorization.workspace(
      workspaceId,
      userId,
      IAM_ACTION.GeneralTestRead,
    );
    const task = await this.tasks.findOne({
      where: {id, workspaceId, kind: 'general_testing'},
    });
    if (!task) throw new HttpErrors.NotFound('General test not found');
    const runs = await this.runs.find({
      where: {taskId: id},
      order: ['createdAt ASC', 'id ASC'],
    });
    const results = await this.results.find({
      where: {runId: {inq: runs.map(run => run.id)}},
    });
    const candidates = await this.candidates.find({
      where: {taskId: id, workspaceId},
      order: ['createdAt ASC'],
    });
    const live = runs.length
      ? ((await this.events.execute(
          `SELECT DISTINCT ON (run_id) run_id AS "runId", payload FROM execution.run_event WHERE run_id = ANY($1::uuid[]) AND type='agent.metrics' ORDER BY run_id, sequence DESC`,
          [runs.map(run => run.id)],
        )) as {
          runId: string;
          payload: Pick<AgentResult, 'tokenUsage' | 'failedToolCalls'>;
        }[])
      : [];
    const metrics = {
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      reportedRequests: 0,
      unreportedRequests: 0,
      elapsedSeconds: Math.max(
        0,
        ((task.endedAt ? new Date(task.endedAt).getTime() : Date.now()) -
          new Date(task.createdAt!).getTime()) /
          1000,
      ),
      failedToolCalls: 0,
      toolCalls: 0,
    };
    for (const run of runs) {
      const item = results.find(result => result.runId === run.id)?.result ?? {
        ...live.find(event => event.runId === run.id)?.payload,
        toolCalls: 0,
      };
      metrics.inputTokens += item.tokenUsage?.inputTokens ?? 0;
      metrics.outputTokens += item.tokenUsage?.outputTokens ?? 0;
      metrics.totalTokens += item.tokenUsage?.totalTokens ?? 0;
      metrics.reportedRequests += item.tokenUsage?.reportedRequests ?? 0;
      metrics.unreportedRequests += item.tokenUsage?.unreportedRequests ?? 0;
      metrics.failedToolCalls += item.failedToolCalls ?? 0;
      metrics.toolCalls += item.toolCalls;
    }

    return {
      task,
      runs: runs.map(run => ({
        id: run.id,
        taskId: run.taskId,
        stage: run.stage,
        attempt: run.attempt,
        status: run.status,
        videoFile: run.videoFile,
        createdAt: run.createdAt,
        startedAt: run.startedAt,
        endedAt: run.endedAt,
        title: run.agentInput?.generalTesting?.title ?? 'Test planning',
      })),
      candidates,
      metrics,
    };
  }

  async cancel(workspaceId: string, id: string, userId: string) {
    await this.detail(workspaceId, id, userId);
    await this.authorization.assert(userId, IAM_ACTION.TaskCancel, {
      type: 'task',
      id,
    });
    await this.workers.cancelTask(id);
  }

  async tick() {
    const tasks = await this.tasks.find({
      where: {kind: 'general_testing', endedAt: {eq: null as unknown as Date}},
      order: ['createdAt ASC'],
      limit: 50,
    });
    // Browser work is queued independently; planning one workspace must not block another.
    for (let index = 0; index < tasks.length; index += 3) {
      await Promise.all(
        tasks.slice(index, index + 3).map(task => this.process(task.id)),
      );
    }
  }

  private async process(id: string) {
    if (this.stopping) return;
    const token = randomUUID();
    const claimed = (await this.tasks.execute(
      `WITH claimed AS (UPDATE execution.task SET workflow_token=$2, workflow_expires_at=now()+interval '3 minutes'
      WHERE id=$1 AND ended_at IS NULL AND NOT cancel_requested AND (workflow_token IS NULL OR workflow_expires_at <= now()) RETURNING id) SELECT id FROM claimed`,
      [id, token],
    )) as {id: string}[];
    if (!claimed.length) return;

    let delayed = false;
    try {
      const task = await this.tasks.findById(id);
      const state = task.generalState!;
      if (
        Date.now() - new Date(task.createdAt!).getTime() >=
        state.limits.timeoutMs
      )
        throw new Error('The general test time budget was reached');
      await this.authorization.workspace(
        task.workspaceId,
        task.requestedBy,
        IAM_ACTION.RunCreate,
      );
      const target = await this.connections.targetForTask(
        task.id,
        task.workspaceId,
        task.environmentId,
      );
      if (target.targetUrl !== task.targetUrl)
        throw new Error('The scheduled target URL changed during the test');

      if (state.phase === 'planning') await this.plan(task, token);
      else await this.reconcile(task, token);
    } catch (error) {
      const status = (error as {statusCode?: number}).statusCode;
      if (status === 502 || status === 503) {
        const seconds = Math.max(
          30,
          (error as {retryAfterSeconds?: number}).retryAfterSeconds ?? 0,
        );
        await this.tasks.updateAll(
          {workflowExpiresAt: new Date(Date.now() + seconds * 1000)},
          {id, workflowToken: token},
        );
        delayed = true;
        return;
      }
      if (!this.stopping) {
        await this.workers.cancelTask(id);
        await this.tasks.updateAll(
          {
            status: 'failed',
            outcome: 'inconclusive',
            endedAt: new Date(),
            result: {summary: (error as Error).message},
          },
          {id, workflowToken: token},
        );
      }
    } finally {
      if (!delayed)
        await this.tasks.updateAll(
          {workflowToken: null, workflowExpiresAt: null},
          {id, workflowToken: token},
        );
    }
  }

  private async plan(task: Task, token: string) {
    const state = task.generalState!;
    const attempts = await this.runs.count({
      taskId: task.id,
      stage: RUN_STAGE.GeneralPlanning,
    });
    if (
      attempts.count >= 3 ||
      state.reservedTokens + GENERAL_PLAN_TOKEN_BUDGET > state.limits.maxTokens
    )
      throw new Error('The planning budget was reached');
    state.reservedTokens += GENERAL_PLAN_TOKEN_BUDGET;
    const reservation = await this.tasks.updateAll(
      {generalState: state},
      {
        id: task.id,
        workflowToken: token,
        endedAt: {eq: null as unknown as Date},
        cancelRequested: false,
      },
    );
    if (!reservation.count) return;
    await this.runs.updateAll(
      {
        status: 'failed',
        endedAt: new Date(),
        error: 'Planning was interrupted before its result was committed',
      },
      {taskId: task.id, stage: RUN_STAGE.GeneralPlanning, status: 'running'},
    );
    const run = await this.runs.create({
      id: randomUUID(),
      taskId: task.id,
      workspaceId: task.workspaceId,
      environmentId: task.environmentId,
      userId: task.requestedBy,
      stage: RUN_STAGE.GeneralPlanning,
      attempt: attempts.count + 1,
      scriptName: 'agent',
      status: 'running',
      startedAt: new Date(),
      agentInput: {prompt: task.issueBody, targetUrl: task.targetUrl!},
      viewTokenHash: createHash('sha256').update(randomBytes(32)).digest('hex'),
    });
    const cancellation = new AbortController();
    this.planning.add(cancellation);
    const remaining =
      state.limits.timeoutMs -
      (Date.now() - new Date(task.createdAt!).getTime());
    const timer = setInterval(() => {
      this.tasks
        .findById(task.id)
        .then(current => {
          if (
            current.cancelRequested ||
            current.endedAt ||
            current.workflowToken !== token
          )
            cancellation.abort();
        })
        .catch(() => cancellation.abort());
    }, 1000);
    try {
      const patches = await this.patches.find({
        where: {
          environmentId: task.environmentId,
          scopeOrigin: new URL(task.targetUrl!).origin,
          status: 'pending',
        },
        order: ['createdAt ASC'],
        limit: 5,
      });
      const hints = patches.map(patch => ({
        path: patch.scopePath,
        reason: patch.reason.slice(0, 300),
      }));
      const {
        plan,
        metrics,
        attempts: responseAttempts,
      } = await planGeneralTest(
        new OpenAiCompatibleProvider(),
        task.targetUrl!,
        task.issueBody,
        hints,
        AbortSignal.any([
          cancellation.signal,
          AbortSignal.timeout(Math.max(1, Math.min(90000, remaining))),
        ]),
        state.limits.maxAreas,
      );
      if (
        patches.length &&
        !plan.areas.some(area => area.path === patches[0].scopePath)
      ) {
        plan.areas = [
          ...plan.areas.slice(0, state.limits.maxAreas - 1),
          {
            title: 'Check stored knowledge',
            path: patches[0].scopePath,
            instruction:
              'Visit this route safely and check supplied knowledge patch candidates against fresh observations. Use the knowledge verification tools; do not invent a bug.',
          },
        ];
      }
      const transaction = await this.tasks.beginTransaction(
        IsolationLevel.READ_COMMITTED,
      );
      try {
        await this.tasks.execute(
          'SELECT id FROM execution.task WHERE id=$1 FOR UPDATE',
          [task.id],
          {transaction},
        );
        const current = await this.tasks.findById(task.id, undefined, {
          transaction,
        });
        if (
          current.endedAt ||
          current.cancelRequested ||
          current.workflowToken !== token
        ) {
          await transaction.rollback();
          return;
        }
        const result: AgentResult = {
          verdict: 'passed',
          summary: plan.summary,
          confidence: 0,
          steps: [],
          observations: [],
          stopReason: 'finished',
          turns: responseAttempts,
          toolCalls: responseAttempts,
          tokenUsage: metrics,
          model: process.env.AI_MODEL ?? 'qwen3:8b',
          promptVersion: GENERAL_PLAN_PROMPT_VERSION,
        };
        await this.results.create(
          {
            runId: run.id,
            type: RUN_RESULT_TYPE.GeneralPlanning,
            status: result.verdict,
            confidence: 0,
            result,
          },
          {transaction},
        );
        await this.runs.updateById(
          run.id,
          {status: 'completed', endedAt: new Date()},
          {transaction},
        );
        await this.events.create(
          {
            runId: run.id,
            type: 'agent.activity',
            payload: {kind: 'message', text: plan.summary},
          },
          {transaction},
        );
        await this.events.create(
          {runId: run.id, type: 'run.completed', payload: {}},
          {transaction},
        );
        await this.tasks.updateById(
          task.id,
          {
            status: 'running',
            startedAt: task.startedAt ?? new Date(),
            generalState: {
              ...state,
              phase: 'exploring',
              summary: plan.summary,
              areas: plan.areas,
              reservedTokens: state.reservedTokens,
            },
          },
          {transaction},
        );
        await transaction.commit();
      } catch (error) {
        await transaction.rollback();
        throw error;
      }
    } catch (error) {
      await this.runs.updateAll(
        {
          status: 'failed',
          endedAt: new Date(),
          error: (error as Error).message,
        },
        {id: run.id, status: 'running'},
      );
      throw error;
    } finally {
      clearInterval(timer);
      this.planning.delete(cancellation);
    }
  }

  private async reconcile(task: Task, token: string) {
    const transaction = await this.tasks.beginTransaction(
      IsolationLevel.READ_COMMITTED,
    );
    const options = {transaction};
    try {
      await this.tasks.execute(
        'SELECT id FROM execution.task WHERE id=$1 FOR UPDATE',
        [task.id],
        options,
      );
      task = await this.tasks.findById(task.id, undefined, options);
      if (
        task.endedAt ||
        task.cancelRequested ||
        task.workflowToken !== token
      ) {
        await transaction.rollback();
        return;
      }
      const state = task.generalState!;
      state.incompleteRuns ??= [];
      const runs = await this.runs.find(
        {where: {taskId: task.id}, order: ['createdAt ASC']},
        options,
      );
      for (const run of runs.filter(
        item =>
          item.stage !== RUN_STAGE.GeneralPlanning &&
          !['queued', 'running'].includes(item.status) &&
          !state.processedRuns.includes(item.id),
      )) {
        const stored = await this.results.findOne(
          {where: {runId: run.id}},
          options,
        );
        if (stored) {
          if (run.stage === RUN_STAGE.GeneralDiscovery) {
            if (
              !(await this.candidateFlow.validEvidence(
                run,
                stored.result,
                transaction,
              ))
            )
              state.incompleteRuns.push(run.id);
            await this.candidateFlow.capture(
              task,
              run,
              stored.result,
              transaction,
            );
          } else {
            const candidate = await this.candidates.findOne(
              {where: {taskId: task.id, verificationRunId: run.id}},
              options,
            );
            if (candidate)
              await this.candidateFlow.verify(
                candidate,
                run,
                stored.result,
                transaction,
              );
          }
        }
        if (!stored) {
          state.incompleteRuns.push(run.id);
          await this.candidates.updateAll(
            {verificationStatus: 'inconclusive'},
            {taskId: task.id, verificationRunId: run.id},
            options,
          );
        }
        state.processedRuns.push(run.id);
      }
      const candidates = await this.candidates.find(
        {where: {taskId: task.id}},
        options,
      );
      let active = runs.filter(run =>
        ['queued', 'running'].includes(run.status),
      ).length;
      const canCreate = () =>
        active < state.limits.parallelism &&
        state.reservedTokens + state.limits.runTokens <=
          state.limits.maxTokens &&
        (state.reservedToolCalls ?? 0) + state.limits.maxToolCalls <=
          (state.limits.totalToolCalls ?? 180);
      for (const [index, area] of state.areas!.entries()) {
        if (!canCreate()) break;
        if (
          runs.some(
            run =>
              run.stage === RUN_STAGE.GeneralDiscovery &&
              run.attempt === index + 1,
          )
        )
          continue;
        await this.newRun(task, area, index + 1, undefined, transaction);
        state.reservedTokens += state.limits.runTokens;
        state.reservedToolCalls =
          (state.reservedToolCalls ?? 0) + state.limits.maxToolCalls;
        active++;
      }
      for (const candidate of candidates.filter(
        item =>
          item.verificationStatus === 'pending' && !item.verificationRunId,
      )) {
        if (!canCreate()) break;
        const source = runs.find(run => run.id === candidate.sourceRunId)!;
        const run = await this.newRun(
          task,
          state.areas![source.attempt! - 1],
          source.attempt!,
          candidate,
          transaction,
        );
        await this.candidates.updateById(
          candidate.id,
          {verificationRunId: run.id},
          options,
        );
        state.reservedTokens += state.limits.runTokens;
        state.reservedToolCalls =
          (state.reservedToolCalls ?? 0) + state.limits.maxToolCalls;
        active++;
      }
      const allExplored = state.areas!.every((_, index) =>
        runs.some(
          run =>
            run.stage === RUN_STAGE.GeneralDiscovery &&
            run.attempt === index + 1,
        ),
      );
      const allVerified = candidates.every(
        item => item.verificationStatus !== 'pending',
      );
      const budgetExhausted = !canCreate() && active === 0;
      if (active === 0 && ((allExplored && allVerified) || budgetExhausted)) {
        const storedResults = await this.results.find(
          {
            where: {
              runId: {
                inq: runs
                  .filter(run => run.stage !== RUN_STAGE.GeneralPlanning)
                  .map(run => run.id),
              },
            },
          },
          options,
        );
        const uncertain =
          state.incompleteRuns.length > 0 ||
          storedResults.some(
            item =>
              item.result.verdict === 'inconclusive' ||
              item.result.stopReason !== 'finished',
          ) ||
          (budgetExhausted && !(allExplored && allVerified)) ||
          candidates.some(item => item.verificationStatus === 'inconclusive') ||
          runs.some(
            run =>
              run.stage !== RUN_STAGE.GeneralPlanning &&
              run.status !== 'completed',
          );
        const confirmed = candidates.filter(
          item => item.verificationStatus === 'confirmed',
        ).length;
        const outcome = confirmed
          ? 'failed'
          : uncertain
            ? 'inconclusive'
            : 'passed';
        state.phase = 'completed';
        await this.tasks.updateById(
          task.id,
          {
            status: 'completed',
            outcome,
            endedAt: new Date(),
            generalState: state,
            result: {
              summary: `${confirmed} independently confirmed issue(s) in the exercised areas.${uncertain ? ' Some checks could not be completed within the available budget.' : ''}`,
              confirmedCandidates: confirmed,
            },
          },
          options,
        );
      } else {
        state.phase = allExplored ? 'verifying' : 'exploring';
        await this.tasks.updateById(task.id, {generalState: state}, options);
      }
      await transaction.commit();
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
    const existingQueued = await this.runs.find({
      where: {taskId: task.id, status: 'queued'},
    });
    for (const run of existingQueued) {
      try {
        await this.workers.enqueueRecordedRun(run.id);
      } catch (error) {
        console.info('General test dispatch will retry', {
          runId: run.id,
          error: (error as Error).message,
        });
      }
    }
  }

  private newRun(
    task: Task,
    area: GeneralArea,
    attempt: number,
    candidate: IssueCandidate | undefined,
    transaction: Transaction,
  ) {
    const limits = task.generalState!.limits;
    const input: AgentInput = {
      prompt: candidate
        ? `Independently replay this candidate: ${candidate.title}`
        : `Explore ${area.path}: ${area.instruction}`,
      targetUrl: task.targetUrl!,
      generalTesting: {path: area.path, title: area.title},
      budget: {
        maxTurns: limits.maxTurns,
        maxToolCalls: limits.maxToolCalls,
        timeoutMs: limits.runTimeoutMs,
        maxTokens: limits.runTokens,
      },
      reproduction: {
        issue: {
          id: task.id,
          number: 0,
          url: task.targetUrl!,
          title: area.title,
          body: `${task.issueBody}\nAssigned area: ${area.path}\n${area.instruction}`,
        },
        environment: {
          id: task.environmentId,
          name: area.title,
          baseUrl: task.targetUrl!,
        },
        expectedBehavior: candidate?.details.expectedBehavior ?? null,
        reportedBehavior: candidate?.details.actualBehavior ?? null,
      },
      ...(candidate
        ? {
            verification: {
              kind: 'step_verification' as const,
              sourceRunId: candidate.sourceRunId,
              claim: 'reproduced' as const,
              ...candidate.details,
            },
          }
        : {}),
    };
    return this.runs.create(
      {
        id: randomUUID(),
        taskId: task.id,
        workspaceId: task.workspaceId,
        environmentId: task.environmentId,
        userId: task.requestedBy,
        stage: candidate
          ? RUN_STAGE.CandidateVerification
          : RUN_STAGE.GeneralDiscovery,
        attempt,
        scriptName: 'agent',
        status: 'queued',
        agentInput: input,
        viewTokenHash: createHash('sha256')
          .update(randomBytes(32))
          .digest('hex'),
      },
      {transaction},
    );
  }
}
