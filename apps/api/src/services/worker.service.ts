import {GENERAL_PLAN_PROMPT_VERSION} from '../ai/general-testing';
import {IAM_ACTION, IAM_RESOURCE_TYPE} from '../authorization/types';
import {IamAuthorizationService} from './iam-authorization.service';
import {EnvironmentKnowledgeService} from './environment-knowledge.service';
import {BindingScope, inject, lifeCycleObserver, service} from '@loopback/core';
import {IsolationLevel, repository} from '@loopback/repository';
import {HttpErrors, Response} from '@loopback/rest';
import {GithubConnectionService} from './github-connection.service';
import {AgentInput, AgentResult, AGENT_VERDICT} from '../ai/types';
import {normalizeTargetUrl} from '../ai/config';
import {agentPrompt} from '../ai/verification-prompt';
import {reproductionInput} from '../ai/reproduction-input';
import {stageLimits} from '../ai/stage-limits';
import {ReproductionResultService} from './reproduction-result.service';
import {DelayedError, Job, Queue, Worker} from 'bullmq';
import {WorkerCapacityService} from './worker-capacity.service';
import Redis from 'ioredis';
import {execFile, fork} from 'node:child_process';
import {promisify} from 'node:util';
import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import {access, rename, rm} from 'node:fs/promises';
import path from 'node:path';
import {
  isRunFinished,
  Run,
  RUN_RESULT_TYPE,
  RUN_STAGE,
  RUN_STATUS,
  TASK_STATUS,
} from '../models';
import {
  GithubIssueRepository,
  RunEventRepository,
  RunRepository,
  RunResultRepository,
  TaskRepository,
} from '../repositories';
import {
  WorkerMessage,
  WorkerResult,
  WorkerScriptName,
  WORKER_SCRIPT,
} from '../workers/protocol';

const executeFile = promisify(execFile);

export const WORKER_SERVICE_BINDING_KEY = 'services.WorkerService';
export const WORKER_SERVICE_OPTIONS_BINDING_KEY =
  'services.WorkerService.options';

export interface WorkerServiceOptions {
  enabled?: boolean;
}

interface RunJob {
  runId: string;
}

@lifeCycleObserver('worker', {scope: BindingScope.SINGLETON})
export class WorkerService {
  private readonly queueName = process.env.WORKER_QUEUE_NAME ?? 'relay-browser';
  private readonly concurrency = Number(process.env.WORKER_CONCURRENCY ?? 2);
  private readonly timeoutMs =
    Number(process.env.WORKER_TIMEOUT_SECONDS ?? 120) * 1000;
  private readonly videoDirectory = path.resolve(
    process.env.WORKER_VIDEO_DIR ||
      path.join(__dirname, '../../storage/worker-videos'),
  );
  private readonly exampleUrl =
    process.env.WORKER_EXAMPLE_URL ?? 'https://demo.playwright.dev/todomvc';
  private readonly actionDelayMs = Number(
    process.env.WORKER_ACTION_DELAY_MS ?? 1000,
  );
  private readonly conversions = new Map<string, Promise<string>>();
  private conversionQueue: Promise<unknown> = Promise.resolve();
  private readonly cancellations = new Map<string, () => void>();
  private readonly streams = new Set<() => void>();
  private readonly cancelChannel = `${this.queueName}:cancel`;
  private queue?: Queue<RunJob>;
  private capacityMonitor?: Queue<RunJob>;
  private queueHealth?: { checkedAt: number; state: Promise<'connected' | 'paused' | 'no-consumers' | 'unknown'> };

  private worker?: Worker<RunJob>;
  private publisher?: Redis;
  private subscriber?: Redis;
  private initializing?: Promise<void>;
  private stopping = false;
  private recovery?: ReturnType<typeof setInterval>;
  private recovering = false;
  private readonly killWorkers = new Map<string, () => void>();
  private readonly workerHeartbeats = new Map<
    string,
    (deadline: number) => void
  >();

  constructor(
    @repository(RunRepository) private runs: RunRepository,
    @repository(RunEventRepository) private events: RunEventRepository,
    @repository(RunResultRepository) private results: RunResultRepository,
    @repository(TaskRepository) private tasks: TaskRepository,
    @repository(GithubIssueRepository) private issues: GithubIssueRepository,
    @service(ReproductionResultService)
    private reproductionResults: ReproductionResultService,
    @service(GithubConnectionService)
    private githubConnections: GithubConnectionService,
    @service(WorkerCapacityService) private capacity: WorkerCapacityService,
    @service(IamAuthorizationService)
    private authorization: IamAuthorizationService,
    @inject(WORKER_SERVICE_OPTIONS_BINDING_KEY, {optional: true})
    private options: WorkerServiceOptions = {},
    @service(EnvironmentKnowledgeService)
    private knowledge?: EnvironmentKnowledgeService,
  ) {
    for (const [name, value] of Object.entries({
      WORKER_CONCURRENCY: this.concurrency,
      WORKER_TIMEOUT_SECONDS: this.timeoutMs / 1000,
    })) {
      if (!Number.isSafeInteger(value) || value <= 0) {
        throw new Error(`${name} must be a positive integer`);
      }
    }

    if (!Number.isSafeInteger(this.actionDelayMs) || this.actionDelayMs < 0) {
      throw new Error('WORKER_ACTION_DELAY_MS must be a non-negative integer');
    }
  }

  async start(): Promise<void> {
    if (this.options.enabled ?? process.env.WORKER_ENABLED !== 'false') {
      await this.initialize();
    }
  }

  async create(
    scriptName: WorkerScriptName,
    userId?: string,
    agentInput?: AgentInput,
    context?: {workspaceId: string; environmentId: string},
  ): Promise<{run: Run; viewToken: string}> {
    if (context) {
      if (!userId)
        throw new HttpErrors.Unauthorized(
          'A user is required for workspace runs',
        );

      await this.authorization.workspace(
        context.workspaceId,
        userId,
        IAM_ACTION.RunCreate,
      );
    }

    if (this.stopping) {
      throw new HttpErrors.ServiceUnavailable(
        'Worker infrastructure is stopping',
      );
    }

    if (!Object.values(WORKER_SCRIPT).includes(scriptName)) {
      throw new HttpErrors.BadRequest('Unknown worker script');
    }

    if (scriptName === WORKER_SCRIPT.Agent) {
      if (!agentInput?.prompt.trim() || agentInput.prompt.length > 4000) {
        throw new HttpErrors.BadRequest(
          'An agent prompt of 1 to 4000 characters is required',
        );
      }

      try {
        agentInput = {
          ...agentInput,
          targetUrl: normalizeTargetUrl(agentInput.targetUrl),
        };
      } catch {
        throw new HttpErrors.BadRequest(
          'Use a concrete HTTP(S) target URL without credentials',
        );
      }
    }

    await this.initialize();

    const viewToken = randomBytes(32).toString('hex');
    const run = await this.runs.create({
      id: randomUUID(),
      userId,
      scriptName,
      agentInput,
      workspaceId: context?.workspaceId,
      environmentId: context?.environmentId,
      status: RUN_STATUS.Queued,
      viewTokenHash: this.hash(viewToken),
      cancelRequested: false,
    });

    try {
      await this.event(run.id, 'run.queued', {scriptName});
      await this.queueRun(run);
    } catch (error) {
      await this.finish(run.id, {
        status: RUN_STATUS.Failed,
        error: (error as Error).message,
      });
      throw new HttpErrors.ServiceUnavailable('Could not queue the run');
    }

    return {run, viewToken};
  }

  async enqueueRecordedRun(id: string): Promise<void> {
    if (this.stopping)
      throw new HttpErrors.ServiceUnavailable(
        'Worker infrastructure is stopping',
      );
    const run = await this.runs.findById(id);

    if (run.status !== RUN_STATUS.Queued) return;

    await this.initialize();
    await this.queueRun(run);
  }

  private async queueRun(run: Run): Promise<void> {
    await this.capacity.register(this.queueName, run.id);
    await this.queue!.add(
      run.scriptName,
      {runId: run.id},
      {
        jobId: run.id,
        attempts: 1,
        removeOnComplete: {count: 1000},
        removeOnFail: {count: 1000},
      },
    );
    await this.capacity.dispatched(run.id);
  }

  async listOwned(
    userId: string,
    scope: string,
    query: string,
    before?: string,
    limit = 25,
    workspaceId?: string,
  ) {
    await this.authorization.assert(userId, IAM_ACTION.RunList, {
      type: IAM_RESOURCE_TYPE.User,
      id: userId,
    });
    if (workspaceId) await this.authorization.workspace(workspaceId, userId);

    const cursor = before ? await this.getOwned(before, userId) : undefined;

    if (
      cursor &&
      cursor.workspaceId !== (workspaceId ?? null) &&
      (cursor.workspaceId || workspaceId)
    ) {
      throw new HttpErrors.NotFound('Cursor not found');
    }
    const direction = scope === 'queued' ? 'ASC' : 'DESC';
    const comparison = scope === 'queued' ? '>' : '<';
    const rows = (await this.runs.execute(
      `SELECT id FROM execution.run
       WHERE (($7::uuid IS NULL AND workspace_id IS NULL AND user_id = $1) OR (workspace_id = $7::uuid AND EXISTS (SELECT 1 FROM auth.workspace_member m JOIN auth.workspace w ON w.id = m.workspace_id WHERE m.workspace_id = execution.run.workspace_id AND m.user_id = $1 AND w.deleted_at IS NULL)))
         AND ($2 = 'all' OR ($2 = 'active' AND status = 'running') OR ($2 = 'queued' AND status = 'queued'))
         AND (COALESCE(agent_input->>'prompt', script_name) ILIKE $3 OR id::text ILIKE $3)
         AND ($4::timestamptz IS NULL OR (created_at, id) ${comparison} ($4::timestamptz, $5::uuid))
       ORDER BY created_at ${direction}, id ${direction} LIMIT $6`,
      [
        userId,
        scope,
        `%${query.replace(/[\\%_]/g, '\\$&')}%`,
        cursor?.createdAt ?? null,
        cursor?.id ?? null,
        limit + 1,
        workspaceId ?? null,
      ],
    )) as {id: string}[];
    const hasMore = rows.length > limit;
    const ids = rows.slice(0, limit).map(row => row.id);
    const items = ids.length
      ? await this.runs.find({
          where: {id: {inq: ids}},
          order: [`createdAt ${direction}`, `id ${direction}`],
        })
      : [];

    return {items, nextCursor: hasMore ? items[items.length - 1].id : null};
  }

  async availability(workspaceId: string, userId: string) {
    await this.authorization.assert(userId, IAM_ACTION.RunList, {
      type: IAM_RESOURCE_TYPE.User,
      id: userId,
    });
    await this.authorization.workspace(workspaceId, userId);

    const [capacity, state] = await Promise.all([
      this.capacity.snapshot(this.queueName, workspaceId),
      this.getQueueHealth(),
    ]);
    return {...capacity, state};
  }

  private getQueueHealth() {
    // This observes BullMQ consumers without creating one or exposing its Redis client list.
    const now = Date.now();
    if (!this.queueHealth || now - this.queueHealth.checkedAt >= 3000) {
      this.queueHealth = {checkedAt: now, state: this.readQueueHealth()};
    }
    return this.queueHealth.state;
  }

  private async readQueueHealth(): Promise<'connected' | 'paused' | 'no-consumers' | 'unknown'> {
    if (this.stopping) return 'unknown';
    try {
      if (!this.capacityMonitor) {
        this.capacityMonitor = new Queue<RunJob>(this.queueName, {
          connection: {
            ...this.redisOptions(),
            connectTimeout: 1500,
            commandTimeout: 1500,
            maxRetriesPerRequest: 0,
            retryStrategy: () => undefined,
          },
        });
        this.capacityMonitor.on('error', () => {});
      }
      const queue = this.capacityMonitor;
      let timeout: ReturnType<typeof setTimeout> | undefined;
      try {
        const [paused, consumers] = await Promise.race([
          Promise.all([queue.isPaused(), queue.getWorkers()]),
          new Promise<never>((_, reject) => {
            timeout = setTimeout(() => reject(new Error('Queue status timed out')), 1800);
          }),
        ]);
        if (paused) return 'paused';
        // Some managed Redis services return a sentinel rather than consumer records.
        if (consumers.some(consumer => !consumer.rawname)) return 'unknown';
        return consumers.length ? 'connected' : 'no-consumers';
      } finally {
        clearTimeout(timeout);
      }
    } catch {
      const monitor = this.capacityMonitor;
      this.capacityMonitor = undefined;
      monitor?.disconnect().catch(() => undefined);
      return 'unknown';
    }
  }

  async getOwned(id: string, userId: string): Promise<Run> {
    const run = await this.runs.findOne({where: {id}});
    if (!run) {
      throw new HttpErrors.NotFound('Run not found');
    }

    await this.authorization.assert(userId, IAM_ACTION.RunRead, {
      type: IAM_RESOURCE_TYPE.Run,
      id,
    });

    return run;
  }

  async getViewable(id: string, token?: string): Promise<Run> {
    const run = await this.runs.findOne({where: {id}});

    if (
      !run ||
      !!run.workspaceId ||
      !token ||
      !timingSafeEqual(
        Buffer.from(run.viewTokenHash, 'hex'),
        Buffer.from(this.hash(token), 'hex'),
      )
    ) {
      throw new HttpErrors.NotFound('Run not found');
    }

    return run;
  }

  async cancel(id: string): Promise<void> {
    const run = await this.runs.findById(id);

    if (run.taskId) {
      await this.cancelTask(run.taskId);
      return;
    }

    await this.cancelRun(id);
  }

  async cancelTask(taskId: string): Promise<void> {
    const transaction = await this.tasks.beginTransaction(
      IsolationLevel.READ_COMMITTED,
    );
    const options = {transaction};

    try {
      await this.tasks.execute(
        'SELECT id FROM execution.task WHERE id = $1 FOR UPDATE',
        [taskId],
        options,
      );
      const task = await this.tasks.findById(taskId, undefined, options);
      if (task.endedAt) {
        await transaction.commit();
        return;
      }

      await this.tasks.updateById(
        taskId,
        {
          cancelRequested: true,
          status: TASK_STATUS.Cancelled,
          outcome: 'inconclusive',
          endedAt: new Date(),
          result: {
            ...task.result,
            summary: 'The investigation was cancelled.',
            verdict: 'inconclusive',
            verification: 'cancelled',
            nextStage: null,
          },
        },
        options,
      );
      if (task.kind === 'pr_verification') {
        await this.tasks.execute(
          `UPDATE execution.pr_context SET status = 'cancelled',
          error = 'Context collection was cancelled.', completed_at = now(), lease_token = NULL, lease_expires_at = NULL
          WHERE task_id = $1 AND status IN ('pending', 'collecting')`,
          [taskId],
          options,
        );
      }

      await this.runs.updateAll(
        {cancelRequested: true},
        {taskId, status: {inq: [RUN_STATUS.Queued, RUN_STATUS.Running]}},
        options,
      );
      await this.tasks.execute(
        'UPDATE execution.stage_request SET consumed_at = now() WHERE task_id = $1 AND consumed_at IS NULL',
        [taskId],
        options,
      );
      await transaction.commit();
    } catch (error) {
      await transaction.rollback();
      throw error;
    }

    const active = await this.runs.find({
      where: {taskId, status: {inq: [RUN_STATUS.Queued, RUN_STATUS.Running]}},
    });
    await this.initialize();
    for (const run of active) {
      await this.event(run.id, 'run.cancel_requested', {taskId});
      await this.publisher!.publish(this.cancelChannel, run.id);
      if (run.status === RUN_STATUS.Queued)
        await this.finish(run.id, {status: RUN_STATUS.Cancelled}, true);
    }
  }

  private async cancelRun(id: string): Promise<void> {
    const {count} = await this.runs.updateAll(
      {cancelRequested: true},
      {id, status: {inq: [RUN_STATUS.Queued, RUN_STATUS.Running]}},
    );

    if (!count) {
      return;
    }

    await this.event(id, 'run.cancel_requested', {});
    await this.initialize();
    await this.publisher!.publish(this.cancelChannel, id);

    const run = await this.runs.findById(id);

    if (run.status === RUN_STATUS.Queued) {
      await this.finish(id, {status: RUN_STATUS.Cancelled}, true);
    }
  }

  async getResult(id: string) {
    return this.results.findOne({where: {runId: id}});
  }

  async listEvents(id: string, after = 0) {
    return this.events.find({
      where: {runId: id, sequence: {gt: after}},
      order: ['sequence ASC'],
      limit: 1000,
    });
  }

  async activity(
    id: string,
    response: Response,
    after = 0,
    userId?: string,
  ): Promise<void> {
    let closed = false;
    const close = () => {
      if (closed) {
        return;
      }

      closed = true;
      this.streams.delete(close);
      response.end();
    };

    response.on('close', close);
    this.streams.add(close);
    response.setHeader('Content-Type', 'text/event-stream');
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Accel-Buffering', 'no');
    response.flushHeaders();

    try {
      while (!closed) {
        if (userId) {
          try {
            await this.getOwned(id, userId);
          } catch {
            break;
          }
        }

        const events = await this.listEvents(id, after);

        for (const event of events) {
          if (closed) {
            break;
          }

          const ready = response.write(
            `id: ${event.sequence}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`,
          );
          after = event.sequence;

          if (!ready) {
            await new Promise<void>(resolve => {
              const resume = () => {
                response.off('drain', resume);
                response.off('close', resume);
                resolve();
              };

              response.once('drain', resume);
              response.once('close', resume);
            });
          }
        }

        if (
          !events.length &&
          isRunFinished((await this.runs.findById(id)).status)
        ) {
          break;
        }

        if (!closed) {
          await new Promise(resolve => setTimeout(resolve, 250));
        }
      }
    } finally {
      close();
    }
  }

  async screenshotPath(id: string, evidenceId: string): Promise<string> {
    const evidence = await this.events.findOne({
      where: {id: evidenceId, runId: id, type: 'agent.evidence'},
    });
    if (
      evidence?.payload.screenshotFile !== `${id}/screenshots/${evidenceId}.jpg`
    )
      throw new HttpErrors.NotFound('Screenshot not found');
    const file = path.join(
      this.videoDirectory,
      id,
      'screenshots',
      `${evidenceId}.jpg`,
    );
    try {
      await access(file);
    } catch {
      throw new HttpErrors.NotFound('Screenshot not found');
    }

    return file;
  }

  videoPath(id: string): string {
    return path.join(this.videoDirectory, id, 'session.webm');
  }

  async playbackPath(id: string): Promise<string> {
    const file = path.join(path.dirname(this.videoPath(id)), 'playback.mp4');

    try {
      await access(file);

      return file;
    } catch {
      const existing = this.conversions.get(id);

      if (existing) return existing;
    }

    const conversion = this.conversionQueue
      .catch(() => {})
      .then(async () => {
        const temporary = file.replace('.mp4', '.tmp.mp4');

        try {
          await executeFile(
            process.env.WORKER_FFMPEG_PATH ?? 'ffmpeg',
            [
              '-nostdin',
              '-y',
              '-i',
              this.videoPath(id),
              '-c:v',
              'libx264',
              '-preset',
              'veryfast',
              '-pix_fmt',
              'yuv420p',
              '-movflags',
              '+faststart',
              '-an',
              temporary,
            ],
            {timeout: 60000},
          );
          await rename(temporary, file);

          return file;
        } catch {
          await rm(temporary, {force: true});
          throw new HttpErrors.ServiceUnavailable(
            'Recording playback requires FFmpeg with H.264 support',
          );
        }
      })
      .finally(() => this.conversions.delete(id));
    this.conversions.set(id, conversion);
    this.conversionQueue = conversion;

    return conversion;
  }

  async stream(run: Run, response: Response, userId?: string): Promise<void> {
    if (isRunFinished(run.status)) {
      response.status(204).end();
      return;
    }

    await this.initialize();

    if (response.destroyed || response.writableEnded) return;

    const subscriber = new Redis(this.redisOptions());
    const channel = this.frameChannel(run.id);
    let closed = false;

    const close = () => {
      if (closed) {
        return;
      }

      closed = true;
      clearInterval(heartbeat);
      this.streams.delete(close);
      subscriber.disconnect();
      response.end();
    };

    const write = (data: string) => {
      if (data === 'end') {
        close();
      } else if (!closed && !response.writableNeedDrain) {
        const frame = Buffer.from(data, 'base64');

        response.write(
          `--relay-frame\r\nContent-Type: image/jpeg\r\nContent-Length: ${frame.length}\r\n\r\n`,
        );
        response.write(frame);
        response.write('\r\n');
      }
    };

    const heartbeat = setInterval(() => {
      (userId ? this.getOwned(run.id, userId) : this.runs.findById(run.id))
        .then(current => {
          if (isRunFinished(current.status)) {
            close();
          }
        })
        .catch(close);
    }, 2000);

    response.on('close', close);
    subscriber.on('error', close);
    subscriber.on('message', (_channel, data) => write(data));
    this.streams.add(close);

    try {
      await subscriber.subscribe(channel);

      if (closed) return;

      response.setHeader(
        'Content-Type',
        'multipart/x-mixed-replace; boundary=relay-frame',
      );
      response.setHeader('X-Accel-Buffering', 'no');
      response.flushHeaders();

      const latest = await this.publisher!.get(this.frameKey(run.id));

      if (latest) {
        write(latest);
      }
    } catch (error) {
      if (closed) return;

      close();
      throw error;
    }
  }

  async stop(): Promise<void> {
    this.stopping = true;
    clearInterval(this.recovery);

    for (const cancel of this.cancellations.values()) {
      cancel();
    }

    await this.worker?.close();

    for (const close of this.streams) {
      close();
    }

    await this.queue?.close();
    await this.capacityMonitor?.disconnect();
    this.subscriber?.disconnect();
    this.publisher?.disconnect();
  }

  private initialize(): Promise<void> {
    this.initializing ??= this.connect().catch(async error => {
      this.publisher?.disconnect();
      this.subscriber?.disconnect();
      await Promise.allSettled([this.worker?.close(true), this.queue?.close()]);
      this.worker = undefined;
      this.queue = undefined;
      this.publisher = undefined;
      this.subscriber = undefined;
      this.initializing = undefined;
      throw error;
    });

    return this.initializing;
  }

  private async connect(): Promise<void> {
    const connection = this.redisOptions();

    this.publisher = new Redis(connection);
    this.publisher.on('error', error =>
      console.error('Worker Redis error:', error.message),
    );
    this.subscriber = new Redis(connection);
    this.subscriber.on('error', error =>
      console.error('Worker subscription error:', error.message),
    );
    this.subscriber.on('message', (_channel, id) => {
      this.cancellations.get(id)?.();
    });

    await this.publisher.ping();
    await this.subscriber.subscribe(this.cancelChannel);

    this.queue = new Queue<RunJob>(this.queueName, {connection});
    this.worker = new Worker<RunJob>(
      this.queueName,
      (job, token) => this.execute(job, token),
      {
        connection: {...connection, maxRetriesPerRequest: null},
        concurrency: this.concurrency,
        maxStalledCount: 0,
      },
    );
    this.worker.on('error', error =>
      console.error('Worker queue error:', error.message),
    );
    this.worker.on('failed', (job, error) => {
      if (job) {
        this.killWorkers.get(job.data.runId)?.();
        this.finish(job.data.runId, {
          status: RUN_STATUS.Failed,
          error: error.message,
        }).catch(failure => console.error(failure));
      }
    });

    await this.worker.waitUntilReady();
    this.recovery = setInterval(() => {
      this.recoverExpired().catch(error =>
        console.error('Worker recovery failed:', error.message),
      );
    }, 1000);
    this.recovery.unref();
    await this.recoverExpired();
  }

  private async recoverExpired(): Promise<void> {
    if (this.recovering || this.stopping) return;

    this.recovering = true;

    try {
      await this.capacity.discardFinished(this.queueName);

      for (const pending of await this.capacity.undispatched(this.queueName)) {
        await this.queueRun(await this.runs.findById(pending.id));
      }

      for (const slot of await this.capacity.expired(this.queueName)) {
        this.killWorkers.get(slot.id)?.();
        await this.finish(slot.id, {
          status: RUN_STATUS.Failed,
          error: 'Worker capacity lease expired',
        });
        await this.capacity.release(slot.id, slot.token);
      }
    } finally {
      this.recovering = false;
    }
  }

  private async execute(job: Job<RunJob>, jobToken?: string): Promise<void> {
    const id = job.data.runId;
    const pending = await this.runs.findById(id);

    if (pending.status !== RUN_STATUS.Queued || pending.cancelRequested) return;

    await this.capacity.register(this.queueName, id);
    const reservationStartedAt = Date.now();
    const token = await this.capacity.claim(this.queueName, id);

    if (!token) {
      await job.moveToDelayed(Date.now() + 250, jobToken);
      throw new DelayedError();
    }

    let lost = false;
    let renewing = false;
    const loseLease = () => {
      lost = true;
      this.killWorkers.get(id)?.();
    };
    const leaseMs = this.capacity.leaseSeconds * 1000;
    const watchdogMs = leaseMs * 0.6;
    let deadline = reservationStartedAt + watchdogMs;
    let watchdog = setTimeout(loseLease, Math.max(0, deadline - Date.now()));
    const heartbeat = setInterval(() => {
      if (renewing || lost) return;

      renewing = true;
      const renewedDeadline = Date.now() + watchdogMs;

      this.capacity
        .renew(id, token)
        .then(renewed => {
          if (!renewed) {
            loseLease();
          } else if (!lost) {
            clearTimeout(watchdog);
            deadline = renewedDeadline;
            watchdog = setTimeout(
              loseLease,
              Math.max(0, deadline - Date.now()),
            );
            this.workerHeartbeats.get(id)?.(deadline);
          }
        })
        .catch(loseLease)
        .finally(() => {
          renewing = false;
        });
    }, leaseMs / 5);

    try {
      await this.event(id, 'run.started', {});
      await this.executeRun(
        id,
        () => lost,
        () => deadline,
        token,
      );
    } catch (error) {
      await this.finish(id, {
        status: RUN_STATUS.Failed,
        error: (error as Error).message,
      });
      throw error;
    } finally {
      clearTimeout(watchdog);
      clearInterval(heartbeat);
      await this.capacity.release(id, token);
    }
  }

  private async executeRun(
    id: string,
    leaseLost: () => boolean,
    leaseDeadline: () => number,
    leaseToken: string,
  ): Promise<void> {
    const run = await this.runs.findById(id);

    if (run.taskId) {
      const task = await this.tasks.findById(run.taskId);
      if (task.cancelRequested || task.endedAt) {
        await this.finish(id, {
          status: RUN_STATUS.Cancelled,
          error: 'The investigation is no longer active',
        });
        return;
      }

      await this.tasks.updateAll(
        {status: TASK_STATUS.Running, startedAt: run.startedAt ?? new Date()},
        {
          id: run.taskId,
          status: {inq: [TASK_STATUS.Pending, TASK_STATUS.Queued]},
        },
      );
    }

    let exampleUrl = this.exampleUrl;

    if (run.workspaceId) {
      const targets = (await this.runs.execute(
        'SELECT e.id, e.base_url AS "baseUrl" FROM auth.environment e JOIN auth.workspace w ON w.id = e.workspace_id WHERE e.id = $1 AND w.id = $2 AND e.deleted_at IS NULL AND w.deleted_at IS NULL',
        [run.environmentId, run.workspaceId],
      )) as {id: string; baseUrl: string}[];

      if (!targets.length) {
        await this.finish(run.id, {
          status: RUN_STATUS.Cancelled,
          error: 'Workspace or environment is no longer active',
        });

        return;
      }

      exampleUrl = targets[0].baseUrl;
    }

    if (run.taskId) {
      try {
        const target = await this.githubConnections.targetForTask(
          run.taskId,
          run.workspaceId!,
          run.environmentId!,
        );
        exampleUrl = target.targetUrl;
        if (
          (run.agentInput?.verification ||
            run.agentInput?.fixVerification ||
            run.agentInput?.generalPlanning ||
            run.agentInput?.generalTesting) &&
          new URL(run.agentInput.targetUrl).toString() !==
            new URL(target.targetUrl).toString()
        ) {
          await this.finish(run.id, {
            status: RUN_STATUS.Cancelled,
            error:
              run.agentInput.verification || run.agentInput.fixVerification
                ? 'The target environment URL changed before verification'
                : 'The target environment URL changed before the general test run',
          });
          return;
        }

        if (run.stage === RUN_STAGE.Reproduction) {
          const task = await this.tasks.findById(run.taskId);
          const issue = await this.issues.findById(task.issueId!);

          run.agentInput = reproductionInput(task, issue, {
            ...target.environment,
            baseUrl: target.targetUrl,
          });
        } else if (run.agentInput) {
          run.agentInput = {
            ...run.agentInput,
            targetUrl: target.targetUrl,
            reproduction: run.agentInput.reproduction
              ? {
                  ...run.agentInput.reproduction,
                  environment: {
                    ...run.agentInput.reproduction.environment,
                    name: target.environment.name,
                    baseUrl: target.targetUrl,
                  },
                }
              : undefined,
          };
        }

        await this.runs.updateById(id, {agentInput: run.agentInput});
      } catch {
        await this.finish(run.id, {
          status: RUN_STATUS.Cancelled,
          error:
            'GitHub connection or approved environment is no longer available',
        });

        return;
      }
    }

    if (leaseLost() || Date.now() >= leaseDeadline() || this.stopping) {
      throw new Error('Worker capacity lease lost or infrastructure stopping');
    }

    const executionTimeoutMs = run.agentInput
      ? stageLimits(run.agentInput).timeoutMs
      : this.timeoutMs;

    const child = fork(
      path.join(__dirname, '../workers/browser-worker.js'),
      [],
      {
        stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
      },
    );
    let result: WorkerResult | undefined;
    let journal = Promise.resolve();
    let frames = Promise.resolve();
    let publishingFrame = false;
    let timedOut = false;
    let forceStop: ReturnType<typeof setTimeout> | undefined;

    const terminate = () => {
      if (child.exitCode !== null || child.signalCode !== null) {
        return;
      }

      if (child.connected) {
        child.send({type: 'cancel'});
      }

      forceStop ??= setTimeout(() => child.kill('SIGKILL'), 10000);
    };

    this.cancellations.set(id, terminate);
    this.killWorkers.set(id, () => {
      child.kill('SIGKILL');
    });
    this.workerHeartbeats.set(id, deadline => {
      if (child.connected) child.send({type: 'heartbeat', deadline}, () => {});
    });

    const timeout = setTimeout(() => {
      timedOut = true;
      terminate();
    }, executionTimeoutMs);

    child.on('message', (message: WorkerMessage) => {
      if (message.type === 'knowledge-request') {
        journal = journal.then(async () => {
          let value: unknown;
          let error: string | undefined;

          try {
            if (
              leaseLost() ||
              Date.now() >= leaseDeadline() ||
              this.stopping ||
              !this.knowledge
            )
              throw new Error('Worker knowledge access is unavailable');

            value = await this.knowledge.handle(
              id,
              message.request,
              leaseToken,
            );
          } catch (failure) {
            error = (failure as Error).message;
          }

          if (child.connected)
            child.send(
              {
                type: 'knowledge-result',
                requestId: message.requestId,
                value,
                error,
              },
              () => {},
            );
        });
        journal.catch(() => terminate());
      } else if (message.type === 'event') {
        journal = journal.then(() =>
          this.event(id, message.event, message.payload),
        );
        journal.catch(() => terminate());
      } else if (message.type === 'frame' && !publishingFrame) {
        publishingFrame = true;
        frames = this.publisher!.pipeline()
          .set(this.frameKey(id), message.data, 'EX', 30)
          .publish(this.frameChannel(id), message.data)
          .exec()
          .then(() => {})
          .catch(error => console.error('Frame publish failed:', error.message))
          .finally(() => {
            publishingFrame = false;
          });
      } else if (message.type === 'result') {
        result = message.result;
      }
    });

    const exited = new Promise<void>(resolve => {
      child.once('error', error => {
        result = {status: RUN_STATUS.Failed, error: error.message};
        resolve();
      });
      child.once('exit', (code, signal) => {
        if (!result) {
          result = {
            status: RUN_STATUS.Failed,
            error: `Worker exited without a result (${signal ?? code})`,
          };
        }

        resolve();
      });
    });

    try {
      await this.runs.updateById(id, {workerPid: child.pid});
      await this.event(id, 'worker.spawned', {pid: child.pid});
      child.send({
        type: 'start',
        input: {
          runId: id,
          leaseDeadline: leaseDeadline(),
          scriptName: run.scriptName as WorkerScriptName,
          agentInput: run.agentInput,
          videoDirectory: path.dirname(this.videoPath(id)),
          exampleUrl,
          actionDelayMs: this.actionDelayMs,
          knowledgeEnabled: Boolean(
            this.knowledge && run.environmentId && run.workspaceId,
          ),
        },
      });

      const starting = await this.runs.findById(id);

      if (starting.cancelRequested || this.stopping) {
        terminate();
      }

      await exited;
      await journal;
      await frames;

      const current = await this.runs.findById(id);

      if (leaseLost()) {
        result = {
          ...result!,
          status: RUN_STATUS.Failed,
          error: 'Worker capacity lease lost',
        };
      } else if (timedOut) {
        result = {
          ...result!,
          status: RUN_STATUS.Failed,
          error: 'Worker execution timed out',
        };
      } else if (current.cancelRequested || this.stopping) {
        result = {...result!, status: RUN_STATUS.Cancelled, error: undefined};
      }

      await this.event(id, 'worker.exited', {pid: child.pid});
      await this.finish(id, result!);

      if (result!.status === RUN_STATUS.Failed) {
        throw new Error(result!.error ?? 'Browser execution failed');
      }
    } catch (error) {
      terminate();
      await exited;
      await journal.catch(() => {});
      await this.finish(id, {
        status: RUN_STATUS.Failed,
        error: (error as Error).message,
      });
      throw error;
    } finally {
      clearTimeout(timeout);
      this.cancellations.delete(id);
      this.killWorkers.delete(id);
      this.workerHeartbeats.delete(id);

      if (forceStop) {
        clearTimeout(forceStop);
      }
    }
  }

  private async finish(
    id: string,
    result: WorkerResult,
    queuedOnly = false,
  ): Promise<void> {
    let videoFile = result.videoFile;

    if (!videoFile) {
      try {
        await access(this.videoPath(id));
        videoFile = `${id}/session.webm`;
      } catch {
        videoFile = undefined;
      }
    }

    const finishing = await this.runs.findById(id);
    const transaction = await this.runs.beginTransaction(
      IsolationLevel.READ_COMMITTED,
    );
    const options = {transaction};
    let count = 0;

    try {
      if (finishing.taskId) {
        await this.tasks.execute(
          'SELECT id FROM execution.task WHERE id = $1 FOR UPDATE',
          [finishing.taskId],
          options,
        );
        const task = await this.tasks.findById(
          finishing.taskId,
          undefined,
          options,
        );
        if (task.cancelRequested)
          result = {
            ...result,
            status: RUN_STATUS.Cancelled,
            error: 'The investigation was cancelled.',
          };
      }
      const updated = await this.runs.updateAll(
        {
          status: result.status,
          endedAt: new Date(),
          error: result.error ?? null,
          videoFile: videoFile ?? null,
        },
        {
          id,
          status: {
            inq: queuedOnly
              ? [RUN_STATUS.Queued]
              : [RUN_STATUS.Queued, RUN_STATUS.Running],
          },
        },
        options,
      );

      count = updated.count;

      if (count) {
        const run = await this.runs.findById(id, undefined, options);

        if (run.agentInput) {
          let agentResult: AgentResult = result.agentResult ?? {
            verdict: AGENT_VERDICT.Inconclusive,
            summary: result.error ?? `Run ${result.status}`,
            confidence: 0,
            steps: [],
            observations: [],
            stopReason:
              result.status === RUN_STATUS.Cancelled
                ? 'cancelled'
                : 'provider_error',
            turns: 0,
            toolCalls: 0,
            model: process.env.AI_MODEL ?? 'qwen3:8b',
            promptVersion: run.agentInput.generalPlanning
              ? GENERAL_PLAN_PROMPT_VERSION
              : agentPrompt(run.agentInput).promptVersion,
          };

          if (result.status !== RUN_STATUS.Completed) {
            agentResult.verdict = AGENT_VERDICT.Inconclusive;
            agentResult.confidence = 0;
            if (result.status === RUN_STATUS.Cancelled) {
              agentResult.stopReason = 'cancelled';
            } else if (result.error === 'Worker execution timed out') {
              agentResult.stopReason = 'timeout';
            } else if (agentResult.stopReason === 'finished') {
              agentResult.stopReason = 'browser_error';
            }

            agentResult.summary = result.error ?? `Run ${result.status}`;
          }

          if (
            run.taskId &&
            (await this.tasks.findById(run.taskId, undefined, options)).kind !==
              'general_testing'
          ) {
            agentResult = await this.reproductionResults.complete(
              run,
              result,
              agentResult,
              transaction,
            );
          }

          await this.results.create(
            {
              runId: id,
              type:
                run.stage === RUN_STAGE.GeneralPlanning
                  ? RUN_RESULT_TYPE.GeneralPlanning
                  : run.stage === RUN_STAGE.GeneralDiscovery
                    ? RUN_RESULT_TYPE.GeneralDiscovery
                    : run.stage === RUN_STAGE.CandidateVerification
                      ? RUN_RESULT_TYPE.CandidateVerification
                      : run.stage === RUN_STAGE.FixVerification
                        ? RUN_RESULT_TYPE.FixVerification
                        : run.stage === RUN_STAGE.Critic
                          ? RUN_RESULT_TYPE.Critic
                          : run.stage === RUN_STAGE.StepVerification
                            ? RUN_RESULT_TYPE.StepVerification
                            : run.taskId
                              ? RUN_RESULT_TYPE.IssueReproduction
                              : RUN_RESULT_TYPE.BrowserTest,
              status: agentResult.verdict,
              confidence: agentResult.confidence,
              result: agentResult,
            },
            options,
          );
        }

        await this.events.create(
          {
            runId: id,
            type: `run.${result.status}`,
            payload: {error: result.error, videoFile},
          },
          options,
        );
      }

      await transaction.commit();
    } catch (error) {
      await transaction.rollback();
      throw error;
    }

    if (count) {
      await this.publisher?.del(this.frameKey(id));
      await this.publisher?.publish(this.frameChannel(id), 'end');
    }
  }

  private async event(
    id: string,
    type: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    await this.events.create({
      runId: id,
      type,
      payload,
      ...(type === 'agent.evidence'
        ? {id: payload.sourceEventId as string}
        : {}),
    });
  }

  private redisOptions() {
    return {
      host: process.env.REDIS_HOST ?? '127.0.0.1',
      port: Number(process.env.REDIS_PORT ?? 6379),
      username: process.env.REDIS_USERNAME,
      password: process.env.REDIS_PASSWORD,
      maxRetriesPerRequest: 3,
    };
  }

  private frameChannel(id: string): string {
    return `${this.queueName}:frames:${id}`;
  }

  private frameKey(id: string): string {
    return `${this.queueName}:frame:${id}`;
  }

  private hash(value: string): string {
    return createHash('sha256').update(value).digest('hex');
  }
}
