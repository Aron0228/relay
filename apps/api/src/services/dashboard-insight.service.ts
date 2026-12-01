/* eslint-disable @typescript-eslint/naming-convention -- PostgreSQL row field names. */
import {BindingScope, inject, lifeCycleObserver, service} from '@loopback/core';
import {IsolationLevel, repository} from '@loopback/repository';
import {HttpErrors} from '@loopback/rest';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {RunRepository} from '../repositories';
import {IAM_ACTION} from '../authorization';
import {IamAuthorizationService} from './iam-authorization.service';
import {
  DashboardMetricService,
  DashboardSnapshot,
} from './dashboard-metric.service';
import {AssistantDataService} from './assistant-data.service';
import {answerWithAssistant} from '../ai/assistant-agent';
import {OpenAiCompatibleProvider} from '../ai/openai-compatible.provider';
import {ASSISTANT_TOOL_SCHEMAS} from '../ai/assistant-tools';
import {AssistantSource} from '../ai/assistant-types';
import {GithubAppService} from './github-app.service';
import {GithubConnectionService} from './github-connection.service';
import {
  WORKER_SERVICE_OPTIONS_BINDING_KEY,
  WorkerServiceOptions,
} from './worker.service';

type Answer = Awaited<ReturnType<typeof answerWithAssistant>>;
export interface DashboardInsight {
  id: string;
  workspaceId: string;
  environmentId: string;
  requestedBy: string;
  status: string;
  snapshot: DashboardSnapshot;
  answer?: Answer;
  error?: string;
  createdAt: string;
  completedAt?: string;
  publicationStatus: string;
  publicationAttempts: number;
  publicationError?: string;
  githubUrl?: string;
  issueTitle?: string;
  issueBody?: string;
  publishable: boolean;
}
interface InsightRow {
  id: string;
  workspace_id: string;
  environment_id: string;
  requested_by: string;
  approved_by?: string;
  status: string;
  snapshot: DashboardSnapshot;
  answer?: Answer;
  error?: string;
  created_at: string;
  completed_at?: string;
  publication_status: string;
  publication_error?: string;
  github_url?: string;
  issue_title?: string;
  issue_body?: string;
  publication_uncertain: boolean;
  recurring: boolean;
  repository_id?: string;
  publication_attempts: number;
}
const generateSchema = z
  .object({
    environmentId: z.uuid(),
    days: z
      .union([z.literal(1), z.literal(7), z.literal(30), z.literal(90)])
      .default(7),
    requestId: z.uuid(),
  })
  .strict();
const approvalSchema = z
  .object({
    approve: z.literal(true),
    title: z.string().trim().min(1).max(200),
    description: z.string().trim().min(1).max(12000),
  })
  .strict();

function referencedRuns(sources: AssistantSource[] = []): string[] {
  return [
    ...new Set(
      sources
        .flatMap(source =>
          source.kind === 'run'
            ? [source.id.replace(/^run:/, '')]
            : source.kind === 'event' && typeof source.data.runId === 'string'
              ? [source.data.runId]
              : [],
        )
        .filter(id => z.uuid().safeParse(id).success),
    ),
  ];
}

@lifeCycleObserver('dashboard-insights', {scope: BindingScope.SINGLETON})
export class DashboardInsightService {
  private timer?: ReturnType<typeof setInterval>;
  private pending?: Promise<void>;
  private stopping = false;
  private generations = new Set<AbortController>();

  constructor(
    @repository(RunRepository) private runs: RunRepository,
    @service(IamAuthorizationService)
    private authorization: IamAuthorizationService,
    @service(DashboardMetricService) private metrics: DashboardMetricService,
    @service(AssistantDataService) private data: AssistantDataService,
    @service(GithubAppService) private github: GithubAppService,
    @service(GithubConnectionService)
    private connections: GithubConnectionService,
    @inject(WORKER_SERVICE_OPTIONS_BINDING_KEY, {optional: true})
    private options: WorkerServiceOptions = {},
  ) {}

  start() {
    if (
      this.options.enabled === false ||
      process.env.NODE_ENV === 'test' ||
      process.env.DASHBOARD_ENABLED === 'false'
    )
      return;
    const tick = () => {
      this.pending ??= this.tick()
        .catch(error =>
          console.error(
            'Insight publication failed:',
            (error as Error).message,
          ),
        )
        .finally(() => {
          this.pending = undefined;
        });
    };
    this.timer = setInterval(tick, 5000);
    this.timer.unref();
    tick();
  }

  async stop() {
    this.stopping = true;
    clearInterval(this.timer);

    for (const controller of this.generations) controller.abort();

    await this.pending;
  }

  private async row(workspaceId: string, id: string): Promise<InsightRow> {
    const rows = (await this.runs.execute(
      'SELECT * FROM analytics.insight WHERE id=$1 AND workspace_id=$2',
      [id, workspaceId],
    )) as InsightRow[];
    if (!rows.length) throw new HttpErrors.NotFound('Insight not found');
    return rows[0];
  }

  private view(row: InsightRow): DashboardInsight {
    const publishable =
      row.status === 'completed' &&
      row.answer?.certainty !== 'insufficient' &&
      row.recurring;
    return {
      id: row.id,
      workspaceId: row.workspace_id,
      environmentId: row.environment_id,
      requestedBy: row.requested_by,
      status: row.status,
      snapshot: row.snapshot,
      answer: row.answer,
      error: row.error,
      createdAt: row.created_at,
      completedAt: row.completed_at,
      publicationStatus: row.publication_status,
      publicationAttempts: row.publication_attempts,
      publicationError: row.publication_error,
      githubUrl: row.github_url,
      issueTitle: row.issue_title,
      issueBody: row.issue_body,
      publishable,
    };
  }

  async list(workspaceId: string, userId: string, environmentId?: string) {
    await this.authorization.workspace(
      workspaceId,
      userId,
      IAM_ACTION.DashboardRead,
    );
    const rows = (await this.runs.execute(
      'SELECT * FROM analytics.insight WHERE workspace_id=$1 AND ($2::uuid IS NULL OR environment_id=$2) ORDER BY created_at DESC LIMIT 30',
      [workspaceId, environmentId ?? null],
    )) as InsightRow[];
    const visible: DashboardInsight[] = [];
    for (const row of rows) {
      try {
        await this.evidenceAccess(userId, row);
        visible.push(this.view(row));
      } catch (error) {
        if (![403, 404].includes((error as {statusCode: number}).statusCode))
          throw error;
      }
    }
    return visible;
  }

  async detail(workspaceId: string, userId: string, id: string) {
    await this.authorization.workspace(
      workspaceId,
      userId,
      IAM_ACTION.DashboardRead,
    );
    const row = await this.row(workspaceId, id);
    await this.evidenceAccess(userId, row);
    return this.view(row);
  }

  async generate(workspaceId: string, userId: string, body: unknown) {
    await this.authorization.workspace(
      workspaceId,
      userId,
      IAM_ACTION.InsightGenerate,
    );
    await this.authorization.workspace(
      workspaceId,
      userId,
      IAM_ACTION.AssistantUse,
    );
    const parsed = generateSchema.safeParse(body);
    if (!parsed.success)
      throw new HttpErrors.UnprocessableEntity(
        'Provide an environment, a 1/7/30/90 day period and a request ID',
      );
    const input = parsed.data;
    const snapshot = await this.metrics.read(
      workspaceId,
      userId,
      input.days,
      input.environmentId,
    );
    const transaction = await this.runs.beginTransaction(
      IsolationLevel.READ_COMMITTED,
    );
    const options = {transaction};
    const id = randomUUID();
    try {
      await this.runs.execute(
        'SELECT id FROM auth.workspace WHERE id=$1 FOR UPDATE',
        [workspaceId],
        options,
      );
      await this.authorization.workspace(
        workspaceId,
        userId,
        IAM_ACTION.InsightGenerate,
        transaction,
      );
      const existing = (await this.runs.execute(
        'SELECT * FROM analytics.insight WHERE workspace_id=$1 AND requested_by=$2 AND request_id=$3',
        [workspaceId, userId, input.requestId],
        options,
      )) as InsightRow[];
      if (existing.length) {
        await this.evidenceAccess(userId, existing[0]);

        await transaction.commit();

        return this.view(existing[0]);
      }
      await this.runs.execute(
        "UPDATE analytics.insight SET status='failed',error='Insight generation was interrupted.',completed_at=now() WHERE workspace_id=$1 AND status='pending' AND expires_at<=now()",
        [workspaceId],
        options,
      );
      const active = (await this.runs.execute(
        "SELECT id FROM analytics.insight WHERE workspace_id=$1 AND status='pending'",
        [workspaceId],
        options,
      )) as object[];
      if (active.length)
        throw new HttpErrors.Conflict(
          'An insight is already being generated for this workspace',
        );
      const count = (await this.runs.execute(
        "SELECT count(*)::integer AS n FROM analytics.insight WHERE workspace_id=$1 AND requested_by=$2 AND created_at>now()-interval '1 hour'",
        [workspaceId, userId],
        options,
      )) as {n: number}[];
      if (count[0].n >= 5)
        throw new HttpErrors.TooManyRequests(
          'Generate at most five insights per hour',
        );
      await this.runs.execute(
        "INSERT INTO analytics.insight(id,workspace_id,environment_id,requested_by,request_id,status,snapshot,expires_at) VALUES($1,$2,$3,$4,$5,'pending',$6::jsonb,now()+interval '2 minutes')",
        [
          id,
          workspaceId,
          input.environmentId,
          userId,
          input.requestId,
          JSON.stringify(snapshot),
        ],
        options,
      );
      await transaction.commit();
    } catch (error) {
      await transaction.rollback();
      throw error;
    }

    const access = async () => {
      await this.authorization.workspace(
        workspaceId,
        userId,
        IAM_ACTION.InsightGenerate,
      );
      await this.authorization.workspace(
        workspaceId,
        userId,
        IAM_ACTION.AssistantUse,
      );
      await this.authorization.workspace(
        workspaceId,
        userId,
        IAM_ACTION.DashboardRead,
      );
      await this.authorization.workspace(
        workspaceId,
        userId,
        IAM_ACTION.WorkspaceRead,
      );
    };
    const controller = new AbortController();
    this.generations.add(controller);

    try {
      const answer = await answerWithAssistant(
        new OpenAiCompatibleProvider(),
        `Analyze this dashboard for environment ${input.environmentId}, last ${input.days} complete UTC days. First call getDashboardMetrics and cite its source. Compare with the preceding equal period. Investigate at most one recurring actionable problem using searchRuns, getRun and getRunEvents from at least two distinct relevant runs. Distinguish technical execution failure from a product finding. Quote concrete evidence; do not infer accuracy from completion, confidence or conclusiveness. If evidence is missing, say so. Possible causes must be explicit hypotheses with uncertainties; never treat correlation as cause. End with a concise explanation in the user's language and a suggested follow-up. Do not claim to create an issue.`,
        [],
        async (name, args) => {
          await access();
          if (name === 'getDashboardMetrics') {
            ASSISTANT_TOOL_SCHEMAS[name].parse(args);
            const data = {
              ...snapshot,
              daily: true,
              groups: [
                {stage: 'daily aggregates', status: 'all', ...snapshot.totals},
              ],
            };
            return {
              data,
              sources: [
                {
                  id: snapshot.sourceId,
                  kind: 'metrics',
                  title: 'Dashboard snapshot',
                  data,
                },
              ],
            };
          }
          if (name === 'getRunMetrics')
            throw new Error(
              'Use getDashboardMetrics for this saved dashboard period',
            );

          if (['searchRuns', 'searchEnvironmentKnowledge'].includes(name)) {
            const toolInput = ASSISTANT_TOOL_SCHEMAS[name].parse(
              args,
            ) as Record<string, unknown>;
            args = {...toolInput, environmentId: input.environmentId};

            if (name !== 'searchEnvironmentKnowledge')
              args = {...(args as object), days: input.days};
          }

          const result = await this.data.execute(
            workspaceId,
            userId,
            name,
            args,
            {since: snapshot.since, until: snapshot.until},
          );
          for (const source of result.sources) {
            const runId = referencedRuns([source])[0];
            if (runId) {
              const rows = (await this.runs.execute(
                "SELECT id FROM execution.run WHERE id=$1 AND workspace_id=$2 AND environment_id=$3 AND created_at >= $4::date::timestamp AT TIME ZONE 'UTC' AND created_at < $5::date::timestamp AT TIME ZONE 'UTC'",
                [
                  runId,
                  workspaceId,
                  input.environmentId,
                  snapshot.since,
                  snapshot.until,
                ],
              )) as object[];
              if (!rows.length)
                throw new Error(
                  'Use runs from the selected dashboard environment and period',
                );
            }
          }
          return result;
        },
        async () => {},
        AbortSignal.any([controller.signal, AbortSignal.timeout(90000)]),
        access,
      );
      if (!answer.sources.some(source => source.id === snapshot.sourceId))
        throw new Error('The insight did not cite the dashboard snapshot');
      await access();
      const recurring = await this.recurring(
        workspaceId,
        input.environmentId,
        answer.sources,
      );
      await this.runs.execute(
        "UPDATE analytics.insight SET status='completed',answer=$2::jsonb,recurring=$3,completed_at=now() WHERE id=$1 AND status='pending' AND expires_at>now()",
        [id, JSON.stringify(answer), recurring],
      );
    } catch (error) {
      await this.runs.execute(
        "UPDATE analytics.insight SET status='failed',error=$2,completed_at=now() WHERE id=$1 AND status='pending'",
        [id, (error as Error).message.slice(0, 1200)],
      );
    } finally {
      this.generations.delete(controller);
    }

    return this.detail(workspaceId, userId, id);
  }

  async approve(
    workspaceId: string,
    userId: string,
    id: string,
    body: unknown,
  ) {
    await this.authorization.workspace(
      workspaceId,
      userId,
      IAM_ACTION.InsightPublish,
    );
    const parsed = approvalSchema.safeParse(body);
    if (!parsed.success)
      throw new HttpErrors.UnprocessableEntity(
        'Explicit approval, a title and a description are required',
      );
    const insight = await this.row(workspaceId, id);
    await this.evidenceAccess(userId, insight);

    if (insight.publication_status === 'published') return this.view(insight);
    if (!this.view(insight).publishable)
      throw new HttpErrors.UnprocessableEntity(
        'Publishing requires a sourced insight with evidence from at least two distinct runs',
      );
    const approvedTarget = await this.target(insight);
    const transaction = await this.runs.beginTransaction(
      IsolationLevel.READ_COMMITTED,
    );
    try {
      await this.runs.execute(
        'SELECT id FROM auth.workspace WHERE id=$1 FOR UPDATE',
        [workspaceId],
        {transaction},
      );
      await this.authorization.workspace(
        workspaceId,
        userId,
        IAM_ACTION.InsightPublish,
        transaction,
      );
      const updated = await this.runs.execute(
        `WITH updated AS (UPDATE analytics.insight SET approved_by=$2,issue_title=$3,issue_body=$4,publication_status='pending',publication_attempts=0,publication_next_attempt_at=now(),publication_error=NULL,repository_id=$6
        WHERE id=$1 AND workspace_id=$5 AND publication_status IN ('unapproved','failed') AND (approved_by IS NULL OR (issue_title=$3 AND issue_body=$4)) RETURNING id) SELECT id FROM updated`,
        [
          id,
          userId,
          parsed.data.title,
          parsed.data.description,
          workspaceId,
          approvedTarget.repository.id,
        ],
        {transaction},
      );
      if (!(updated as object[]).length) {
        throw new HttpErrors.Conflict(
          'Publication is already queued, or its approved content differs',
        );
      }

      await transaction.commit();
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
    return this.detail(workspaceId, userId, id);
  }

  private async evidenceAccess(userId: string, row: InsightRow) {
    for (const id of referencedRuns(row.answer?.sources)) {
      await this.authorization.assert(userId, IAM_ACTION.RunRead, {
        type: 'run',
        id,
      });
    }
  }

  private async recurring(
    workspaceId: string,
    environmentId: string,
    sources: AssistantSource[],
  ) {
    const ids = referencedRuns(sources);
    if (ids.length < 2) return false;
    const rows = (await this.runs.execute(
      'SELECT count(DISTINCT COALESCE(task_id,id))::integer AS n FROM execution.run WHERE workspace_id=$1 AND environment_id=$2 AND id=ANY($3::uuid[])',
      [workspaceId, environmentId, ids],
    )) as {n: number}[];
    return rows[0].n >= 2;
  }

  private async target(insight: InsightRow) {
    const rows = (await this.runs.execute(
      'SELECT repository_id FROM auth.environment WHERE id=$1 AND workspace_id=$2 AND deleted_at IS NULL',
      [insight.environment_id, insight.workspace_id],
    )) as {repository_id?: string}[];
    if (
      insight.repository_id &&
      rows[0]?.repository_id !== insight.repository_id
    )
      throw new HttpErrors.Conflict(
        'The environment repository changed after approval',
      );
    if (!rows[0]?.repository_id)
      throw new HttpErrors.UnprocessableEntity(
        'Connect this environment to a GitHub repository first',
      );
    return this.connections.resolveTarget(
      rows[0].repository_id,
      insight.workspace_id,
      insight.environment_id,
    );
  }

  async tick() {
    await this.runs.execute(
      "UPDATE analytics.insight SET status='failed',error='Insight generation was interrupted.',completed_at=now() WHERE status='pending' AND expires_at<=now()",
    );
    const rows = (await this.runs.execute(
      "SELECT id,workspace_id FROM analytics.insight WHERE approved_by IS NOT NULL AND publication_attempts<5 AND ((publication_status IN ('pending','failed') AND publication_next_attempt_at<=now()) OR (publication_status='sending' AND publication_expires_at<=now())) ORDER BY created_at LIMIT 20",
    )) as {id: string; workspace_id: string}[];
    for (const row of rows) {
      if (this.stopping) break;
      await this.publish(row.workspace_id, row.id);
    }
  }

  private async publish(workspaceId: string, id: string) {
    const token = randomUUID();
    const claimed = (await this.runs.execute(
      `WITH claimed AS (UPDATE analytics.insight SET publication_status='sending',publication_token=$2,publication_expires_at=now()+interval '5 minutes',publication_attempts=publication_attempts+1
      WHERE id=$1 AND publication_attempts<5 AND ((publication_status IN ('pending','failed') AND publication_next_attempt_at<=now()) OR (publication_status='sending' AND publication_expires_at<=now())) RETURNING *) SELECT * FROM claimed`,
      [id, token],
    )) as InsightRow[];
    if (!claimed.length) return;
    const insight = claimed[0];
    let posted = false;
    try {
      await this.authorization.workspace(
        workspaceId,
        insight.approved_by!,
        IAM_ACTION.InsightPublish,
      );
      await this.evidenceAccess(insight.approved_by!, insight);
      if (!this.view(insight).publishable)
        throw new Error('Insight evidence is no longer eligible');
      const target = await this.target(insight);
      const installation = Number(target.installation.githubId),
        repositoryId = Number(target.repository.githubId);
      const marker = `<!-- relay-insight:${id} -->`;
      let issue = await this.github.findCandidateIssue(
        installation,
        repositoryId,
        marker,
      );
      if (!issue) {
        if (insight.publication_uncertain)
          throw new Error(
            'Previous GitHub request had an uncertain outcome. No duplicate issue was sent; retry to reconcile it.',
          );
        const runs = referencedRuns(insight.answer?.sources);
        const web = (
          process.env.PUBLIC_WEB_URL ?? 'http://localhost:4200'
        ).replace(/\/$/, '');
        const evidence = runs.map(
          run =>
            `- [Run ${run}](${web}/runs/${run}?workspaceId=${workspaceId})`,
        );
        const body = [
          marker,
          insight.issue_body,
          '### Evidence and context',
          `Runs: ${insight.snapshot.totals.runs}; technical failures: ${insight.snapshot.totals.failed}; conclusive results: ${insight.snapshot.totals.conclusive}; inconclusive results: ${insight.snapshot.totals.inconclusive}; failed tool calls: ${insight.snapshot.totals.failedToolCalls}.`,
          `Previous equal period: ${insight.snapshot.previous.runs} runs, ${insight.snapshot.previous.failed} technical failures.`,
          `[Testing dashboard](${web}/overview?workspaceId=${workspaceId})`,
          `Dashboard: ${insight.snapshot.since} to ${insight.snapshot.until} (UTC, exclusive end). Snapshot generated: ${insight.snapshot.generatedAt}.`,
          `Assessment: ${insight.answer!.certainty}. This insight is an interpretation of recurring observations, not an independently verified root cause.`,
          ...insight.answer!.uncertainties.map(item => `- ${item}`),
          ...evidence,
          '### Original analysis',
          insight.answer!.answer,
          'Published after explicit approval by a workspace administrator. Run recordings require workspace membership.',
        ].join('\n\n');
        const owned = (await this.runs.execute(
          'WITH updated AS (UPDATE analytics.insight SET publication_uncertain=true WHERE id=$1 AND publication_token=$2 RETURNING id) SELECT id FROM updated',
          [id, token],
        )) as object[];
        if (!owned.length || this.stopping) return;
        posted = true;
        issue = await this.github.createIssue(
          installation,
          repositoryId,
          insight.issue_title!,
          body,
        );
      }
      await this.runs.execute(
        "UPDATE analytics.insight SET publication_status='published',github_url=$3,publication_error=NULL,publication_uncertain=false,publication_token=NULL,publication_expires_at=NULL WHERE id=$1 AND publication_token=$2",
        [id, token, issue.url],
      );
    } catch (error) {
      const status = (error as {statusCode?: number}).statusCode;
      const permanent =
        status !== undefined && [400, 401, 403, 404, 409, 422].includes(status);
      await this.runs.execute(
        "UPDATE analytics.insight SET publication_status='failed',publication_error=$3,publication_uncertain=$4,publication_token=NULL,publication_expires_at=NULL,publication_next_attempt_at=now()+interval '1 minute',publication_attempts=CASE WHEN $5 THEN 5 ELSE publication_attempts END WHERE id=$1 AND publication_token=$2",
        [
          id,
          token,
          (error as Error).message.slice(0, 1200),
          insight.publication_uncertain || (posted && !permanent),
          permanent,
        ],
      );
    }
  }
}
