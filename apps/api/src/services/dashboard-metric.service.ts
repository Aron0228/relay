/* eslint-disable @typescript-eslint/naming-convention -- PostgreSQL row field names. */
import {BindingScope, inject, lifeCycleObserver, service} from '@loopback/core';
import {IsolationLevel, repository} from '@loopback/repository';
import {HttpErrors} from '@loopback/rest';
import {createHash} from 'node:crypto';
import {z} from 'zod';
import {RunRepository} from '../repositories';
import {IamAuthorizationService} from './iam-authorization.service';
import {IAM_ACTION} from '../authorization';
import {
  WORKER_SERVICE_OPTIONS_BINDING_KEY,
  WorkerServiceOptions,
} from './worker.service';

export interface MetricDay {
  day: string;
  runs: number;
  completed: number;
  failed: number;
  cancelled: number;
  conclusive: number;
  inconclusive: number;
  findings: number;
  withoutResult: number;
  inputTokens: number;
  outputTokens: number;
  unreportedRequests: number;
  runsWithoutUsage: number;
  failedToolCalls: number;
  durationSeconds: number;
  timedRuns: number;
}
export interface DashboardSnapshot {
  sourceId: string;
  workspaceId: string;
  environmentId?: string;
  since: string;
  until: string;
  generatedAt: string | null;
  stale: boolean;
  days: MetricDay[];
  totals: Omit<MetricDay, 'day'>;
  previous: Omit<MetricDay, 'day'>;
  note: string;
}

const fields = [
  'runs',
  'completed',
  'failed',
  'cancelled',
  'conclusive',
  'inconclusive',
  'findings',
  'withoutResult',
  'inputTokens',
  'outputTokens',
  'unreportedRequests',
  'runsWithoutUsage',
  'failedToolCalls',
  'durationSeconds',
  'timedRuns',
] as const;
function total(days: MetricDay[]): Omit<MetricDay, 'day'> {
  return Object.fromEntries(
    fields.map(key => [
      key,
      days.reduce((sum, day) => sum + Number(day[key] ?? 0), 0),
    ]),
  ) as Omit<MetricDay, 'day'>;
}

@lifeCycleObserver('dashboard-metrics', {scope: BindingScope.SINGLETON})
export class DashboardMetricService {
  private timer?: ReturnType<typeof setInterval>;
  private pending?: Promise<void>;
  private stopping = false;

  constructor(
    @repository(RunRepository) private runs: RunRepository,
    @service(IamAuthorizationService)
    private authorization: IamAuthorizationService,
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
      this.pending ??= this.refreshAll()
        .catch(error =>
          console.error('Dashboard refresh failed:', (error as Error).message),
        )
        .finally(() => {
          this.pending = undefined;
        });
    };
    this.timer = setInterval(tick, 60000);
    this.timer.unref();
    tick();
  }

  async stop() {
    this.stopping = true;
    clearInterval(this.timer);
    await this.pending;
  }

  async refreshAll() {
    const workspaces = (await this.runs.execute(
      'SELECT id FROM auth.workspace WHERE deleted_at IS NULL',
    )) as {id: string}[];
    for (const workspace of workspaces) {
      if (this.stopping) break;
      await this.refresh(workspace.id);
    }
  }

  async refresh(workspaceId: string) {
    const transaction = await this.runs.beginTransaction(
      IsolationLevel.READ_COMMITTED,
    );
    const options = {transaction};
    try {
      await this.runs.execute(
        "SELECT set_config('statement_timeout','15000',true)",
        [],
        options,
      );
      await this.runs.execute(
        'SELECT pg_advisory_xact_lock(hashtextextended($1,0))',
        [`dashboard:${workspaceId}`],
        options,
      );
      const fresh = (await this.runs.execute(
        "SELECT 1 FROM analytics.dashboard_refresh WHERE workspace_id=$1 AND through_day=(now() AT TIME ZONE 'UTC')::date",
        [workspaceId],
        options,
      )) as object[];
      if (fresh.length) {
        await transaction.commit();
        return;
      }

      await this.runs.execute(
        'DELETE FROM analytics.daily_metric WHERE workspace_id=$1',
        [workspaceId],
        options,
      );
      await this.runs.execute(
        `INSERT INTO analytics.daily_metric(workspace_id,environment_id,day,metrics)
        SELECT r.workspace_id,r.environment_id,(r.created_at AT TIME ZONE 'UTC')::date,
        jsonb_build_object('runs',count(*),'completed',count(*) FILTER(WHERE r.status='completed'),
          'failed',count(*) FILTER(WHERE r.status='failed'),'cancelled',count(*) FILTER(WHERE r.status='cancelled'),
          'conclusive',count(*) FILTER(WHERE rr.status IS NOT NULL AND rr.status<>'inconclusive'),
          'inconclusive',count(*) FILTER(WHERE rr.status='inconclusive'),
          'findings',count(*) FILTER(WHERE rr.status IN ('failed','reproduced','not_fixed')),
          'withoutResult',count(*) FILTER(WHERE rr.id IS NULL),
          'inputTokens',COALESCE(sum((rr.result->'tokenUsage'->>'inputTokens')::bigint),0),
          'outputTokens',COALESCE(sum((rr.result->'tokenUsage'->>'outputTokens')::bigint),0),
          'unreportedRequests',COALESCE(sum((rr.result->'tokenUsage'->>'unreportedRequests')::bigint),0),
          'runsWithoutUsage',count(*) FILTER(WHERE rr.result IS NULL OR rr.result->'tokenUsage' IS NULL),
          'failedToolCalls',COALESCE(sum((rr.result->>'failedToolCalls')::bigint),0),
          'durationSeconds',COALESCE(sum(GREATEST(0,extract(epoch FROM (r.ended_at-r.started_at)))),0),
          'timedRuns',count(*) FILTER(WHERE r.ended_at IS NOT NULL AND r.started_at IS NOT NULL))
        FROM execution.run r JOIN auth.environment e ON e.id=r.environment_id AND e.workspace_id=r.workspace_id AND e.deleted_at IS NULL
        LEFT JOIN execution.run_result rr ON rr.run_id=r.id
        WHERE r.workspace_id=$1 AND r.created_at >= ((now() AT TIME ZONE 'UTC')::date-180)::timestamp AT TIME ZONE 'UTC'
          AND r.created_at < (now() AT TIME ZONE 'UTC')::date::timestamp AT TIME ZONE 'UTC'
          AND COALESCE(r.stage,'') <> 'general_planning'
        GROUP BY r.workspace_id,r.environment_id,(r.created_at AT TIME ZONE 'UTC')::date`,
        [workspaceId],
        options,
      );
      await this.runs.execute(
        "INSERT INTO analytics.dashboard_refresh(workspace_id,through_day) VALUES($1,(now() AT TIME ZONE 'UTC')::date) ON CONFLICT(workspace_id) DO UPDATE SET through_day=excluded.through_day,generated_at=now()",
        [workspaceId],
        options,
      );
      await transaction.commit();
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async read(
    workspaceId: string,
    userId: string,
    days = 7,
    environmentId?: string,
  ): Promise<DashboardSnapshot> {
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
    z.object({
      days: z.union([z.literal(1), z.literal(7), z.literal(30), z.literal(90)]),
      environmentId: z.uuid().optional(),
    }).parse({days, environmentId});
    if (environmentId) {
      const found = (await this.runs.execute(
        'SELECT id FROM auth.environment WHERE id=$1 AND workspace_id=$2 AND deleted_at IS NULL',
        [environmentId, workspaceId],
      )) as object[];
      if (!found.length) throw new HttpErrors.NotFound('Environment not found');
    }
    await this.refresh(workspaceId);
    const refresh = (await this.runs.execute(
      `SELECT dr.through_day::text,dr.generated_at,
        COALESCE((SELECT jsonb_agg(jsonb_build_object('day',m.day::text,'metrics',m.metrics) ORDER BY m.day)
        FROM analytics.daily_metric m WHERE m.workspace_id=dr.workspace_id AND ($2::uuid IS NULL OR m.environment_id=$2)
        AND m.day>=dr.through_day-($3::integer*2) AND m.day<dr.through_day),'[]'::jsonb) AS rows
      FROM analytics.dashboard_refresh dr WHERE dr.workspace_id=$1`,
      [workspaceId, environmentId ?? null, days],
    )) as {
      through_day: string;
      generated_at: Date;
      rows: {day: string; metrics: Omit<MetricDay, 'day'>}[];
    }[];
    const until =
      refresh[0]?.through_day ?? new Date().toISOString().slice(0, 10);
    const since = new Date(Date.parse(until) - days * 86400000)
      .toISOString()
      .slice(0, 10);
    const previousSince = new Date(Date.parse(since) - days * 86400000)
      .toISOString()
      .slice(0, 10);
    const rows = refresh[0]?.rows ?? [];
    const buckets: MetricDay[] = [];
    for (
      let date = Date.parse(previousSince);
      date < Date.parse(until);
      date += 86400000
    ) {
      const day = new Date(date).toISOString().slice(0, 10);
      buckets.push({
        day,
        ...total(
          rows
            .filter(row => row.day === day)
            .map(row => ({day, ...row.metrics})),
        ),
      });
    }
    const current = buckets.filter(day => day.day >= since);
    const generatedAt = refresh[0]?.generated_at
      ? new Date(refresh[0].generated_at).toISOString()
      : null;
    const sourceId = `dashboard:${createHash('sha256').update(JSON.stringify({workspaceId, environmentId, since, until, generatedAt, current})).digest('hex').slice(0, 24)}`;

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

    return {
      sourceId,
      workspaceId,
      environmentId,
      since,
      until,
      generatedAt,
      stale: until !== new Date().toISOString().slice(0, 10),
      days: current,
      totals: total(current),
      previous: total(buckets.filter(day => day.day < since)),
      note: 'Stored daily UTC aggregates for runs created on each day; today is excluded. Planning runs are excluded. Counts refer to runs, not independent Tasks. Conclusive results and model confidence are not measured accuracy. Token counts include persisted, provider-reported usage only. Late results are reconciled on the next daily refresh.',
    };
  }
}
