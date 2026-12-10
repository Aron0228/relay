import {DashboardMetricService} from './dashboard-metric.service';
import {BindingScope, injectable, service} from '@loopback/core';
import {repository} from '@loopback/repository';
import {HttpErrors} from '@loopback/rest';
import {randomUUID} from 'node:crypto';
import {ASSISTANT_TOOL, ASSISTANT_TOOL_SCHEMAS} from '../ai/assistant-tools';
import {AssistantSource, AssistantToolOutput} from '../ai/assistant-types';
import {IAM_ACTION} from '../authorization';
import {RunStatus} from '../models/execution/run.model';
import {
  EnvironmentRepository,
  EnvironmentKnowledgeRepository,
  RunRepository,
  RunResultRepository,
  RunEventRepository,
  TaskRepository,
} from '../repositories';
import {IamAuthorizationService} from './iam-authorization.service';

export const ASSISTANT_DATA_SERVICE_BINDING_KEY =
  'services.AssistantDataService';

@injectable({scope: BindingScope.SINGLETON})
export class AssistantDataService {
  constructor(
    @repository(EnvironmentRepository)
    private environments: EnvironmentRepository,
    @repository(EnvironmentKnowledgeRepository)
    private knowledge: EnvironmentKnowledgeRepository,
    @repository(RunRepository) private runs: RunRepository,
    @repository(RunResultRepository) private results: RunResultRepository,
    @repository(RunEventRepository) private events: RunEventRepository,
    @repository(TaskRepository) private tasks: TaskRepository,
    @service(IamAuthorizationService)
    private authorization: IamAuthorizationService,
    @service(DashboardMetricService) private dashboards: DashboardMetricService,
  ) {}

  async execute(
    workspaceId: string,
    userId: string,
    name: string,
    args: unknown,
    window?: {since: string; until: string},
  ): Promise<AssistantToolOutput> {
    await this.authorization.workspace(
      workspaceId,
      userId,
      IAM_ACTION.AssistantUse,
    );
    await this.authorization.workspace(
      workspaceId,
      userId,
      IAM_ACTION.WorkspaceRead,
    );
    if (!Object.prototype.hasOwnProperty.call(ASSISTANT_TOOL_SCHEMAS, name))
      throw new Error('This Assistant tool is not allowed');
    const input = ASSISTANT_TOOL_SCHEMAS[name].parse(args) as {
      environmentId?: string;
      days?: number;
      query?: string;
      status?: RunStatus;
      limit?: number;
      runId?: string;
      beforeSequence?: number;
    };

    if (input.environmentId) {
      const environment = await this.environments.findOne({
        where: {
          id: input.environmentId,
          workspaceId,
          deletedAt: {eq: null as unknown as Date},
        },
      });
      if (!environment) throw new HttpErrors.NotFound('Environment not found');
    }

    switch (name) {
      case ASSISTANT_TOOL.Dashboard: {
        const snapshot = await this.dashboards.read(
          workspaceId,
          userId,
          input.days,
          input.environmentId,
        );
        const data = {
          ...snapshot,
          groups: [
            {stage: 'daily aggregates', status: 'all', ...snapshot.totals},
          ],
          daily: true,
        };
        return {
          data,
          sources: [
            {
              id: snapshot.sourceId,
              kind: 'metrics',
              title: 'Daily dashboard metrics',
              data,
            },
          ],
        };
      }
      case ASSISTANT_TOOL.Guide: {
        const source: AssistantSource = {
          id: 'guide:workflows',
          kind: 'guide',
          title: 'Testing workflows and measurement limits',
          data: {
            workflows: [
              'Task groups one testing workflow; Runs are its individual stages and browser sessions.',
              'Issue reproduction is followed by an independent step verification.',
              'PR fix verification tests the supplied deployment; the application does not prove that deployment matches a commit.',
              'Scheduled general tests plan bounded areas, explore them and independently replay candidates. GitHub issue publication requires user approval.',
              'Environment knowledge is scoped by environment, origin and route, and includes source runs, verification status and version.',
            ],
            limitations: [
              'Provider-reported tokens measure usage; requests without usage make totals incomplete.',
              'A completed run is not necessarily a successful test. A failed tool call does not prove an application defect.',
              'Confidence is a model estimate, not measured accuracy. Accuracy requires an independent ground-truth evaluation.',
              'Observed association across runs does not establish a cause.',
            ],
          },
        };
        return {data: source.data, sources: [source]};
      }
      case ASSISTANT_TOOL.Environments: {
        const rows = await this.environments.find({
          where: {workspaceId, deletedAt: {eq: null as unknown as Date}},
          order: ['name ASC'],
          limit: 50,
        });
        const sources: AssistantSource[] = rows.map(item => ({
          id: `environment:${item.id}`,
          kind: 'environment',
          title: item.name,
          data: {
            id: item.id,
            name: item.name,
            baseUrl: item.baseUrl,
            repositoryId: item.repositoryId,
          },
        }));
        return {
          data: {
            items: sources.map(source => ({
              sourceId: source.id,
              ...source.data,
            })),
            limit: 50,
          },
          sources,
        };
      }
      case ASSISTANT_TOOL.Runs: {
        const since = window
          ? new Date(window.since)
          : new Date(Date.now() - input.days! * 86400000);
        const rows = (await this.runs.execute(
          `SELECT r.id,r.stage,r.status,r.task_id AS "taskId",r.environment_id AS "environmentId",r.created_at AS "createdAt",r.started_at AS "startedAt",r.ended_at AS "endedAt",left(COALESCE(t.issue_title,r.agent_input->>'prompt',r.script_name),200) AS title,rr.result->>'verdict' AS verdict,left(rr.result->>'summary',700) AS summary,rr.result->'tokenUsage' AS "tokenUsage",rr.result->>'stopReason' AS "stopReason"
          FROM execution.run r LEFT JOIN execution.task t ON t.id=r.task_id LEFT JOIN execution.run_result rr ON rr.run_id=r.id
          WHERE r.workspace_id=$1 AND r.created_at >= $2 AND ($3::uuid IS NULL OR r.environment_id=$3) AND ($4='' OR COALESCE(t.issue_title,r.agent_input->>'prompt',r.script_name) ILIKE $5 OR r.id::text=$4)
          AND ($7::timestamptz IS NULL OR r.created_at < $7::timestamptz)
          AND ($8::text IS NULL OR r.status=$8::text)
          ORDER BY r.created_at DESC,r.id DESC LIMIT $6`,
          [
            workspaceId,
            since,
            input.environmentId ?? null,
            input.query,
            `%${input.query}%`,
            input.limit,
            window ? new Date(window.until) : null,
            input.status ?? null,
          ],
        )) as {id: string; title: string; [key: string]: unknown}[];
        const sources = rows.map(row =>
          this.runSource(workspaceId, row.id, row.title, row),
        );
        return {
          data: {
            since,
            limit: input.limit,
            ...(input.status ? {status: input.status} : {}),
            items: sources.map(source => ({
              sourceId: source.id,
              ...source.data,
            })),
          },
          sources,
        };
      }
      case ASSISTANT_TOOL.Run:
      case ASSISTANT_TOOL.Events: {
        const run = await this.runs.findOne({
          where: {id: input.runId, workspaceId},
        });
        if (!run) throw new HttpErrors.NotFound('Run not found');
        await this.authorization.assert(userId, IAM_ACTION.RunRead, {
          type: 'run',
          id: run.id,
        });

        if (name === ASSISTANT_TOOL.Events) {
          const rows = await this.events.find({
            where: {
              runId: run.id,
              type: {
                inq: [
                  'agent.activity',
                  'agent.tool_failed',
                  'agent.evidence',
                  'run.failed',
                  'agent.context_compacted',
                ],
              },
              ...(input.beforeSequence
                ? {sequence: {lt: input.beforeSequence}}
                : {}),
            },
            order: ['sequence DESC'],
            limit: 12,
          });
          const sources: AssistantSource[] = rows.map(event => ({
            id: `event:${event.id}`,
            kind: 'event',
            title: `${event.type} · ${event.sequence}`,
            href: this.runHref(workspaceId, run.id),
            data: {
              runId: run.id,
              eventId: event.id,
              sequence: Number(event.sequence),
              type: event.type,
              createdAt: event.createdAt,
              text: String(
                event.payload.text ??
                  event.payload.observation ??
                  event.payload.output ??
                  event.payload.error ??
                  '',
              ).slice(0, 1400),
              truncated:
                String(
                  event.payload.text ??
                    event.payload.observation ??
                    event.payload.output ??
                    '',
                ).length > 1400,
              tool: event.payload.name,
            },
          }));
          return {
            data: {
              items: sources.map(source => ({
                sourceId: source.id,
                ...source.data,
              })),
              nextBeforeSequence:
                rows.length === 12 ? Number(rows.at(-1)!.sequence) : null,
            },
            sources,
          };
        }

        const saved = await this.results.findOne({where: {runId: run.id}});
        const result = saved?.result;
        const task = run.taskId
          ? await this.tasks.findOne({where: {id: run.taskId, workspaceId}})
          : null;
        const data = {
          id: run.id,
          status: run.status,
          stage: run.stage,
          environmentId: run.environmentId,
          targetUrl: run.agentInput?.targetUrl,
          prompt: run.agentInput?.prompt.slice(0, 1000),
          createdAt: run.createdAt,
          startedAt: run.startedAt,
          endedAt: run.endedAt,
          error: run.error?.slice(0, 1000),
          task: task
            ? {
                id: task.id,
                kind: task.kind,
                title: task.issueTitle,
                status: task.status,
                outcome: task.outcome,
              }
            : null,
          truncated: Boolean(result?.reproduction),
          result: result
            ? {
                verdict: result.verdict,
                summary: result.summary.slice(0, 3000),
                confidence: result.confidence,
                stopReason: result.stopReason,
                turns: result.turns,
                toolCalls: result.toolCalls,
                failedToolCalls: result.failedToolCalls,
                tokenUsage: result.tokenUsage,
                reproduction: result.reproduction
                  ? {
                      preconditions: result.reproduction.preconditions
                        .slice(0, 5)
                        .map(item => item.slice(0, 400)),
                      expectedBehavior:
                        result.reproduction.expectedBehavior.slice(0, 1000),
                      actualBehavior: result.reproduction.actualBehavior.slice(
                        0,
                        1000,
                      ),
                      sourceEventIds: result.reproduction.sourceEventIds.slice(
                        0,
                        20,
                      ),
                      steps: result.reproduction.steps
                        .slice(0, 8)
                        .map(step => ({
                          action: step.action.slice(0, 500),
                          expectedBehavior: step.expectedBehavior.slice(0, 500),
                          actualBehavior: step.actualBehavior.slice(0, 500),
                          sourceEventIds: step.sourceEventIds.slice(0, 10),
                        })),
                    }
                  : undefined,
              }
            : null,
        };
        const source = this.runSource(
          workspaceId,
          run.id,
          task?.issueTitle ?? run.stage ?? run.scriptName,
          data,
        );
        return {data: {sourceId: source.id, ...data}, sources: [source]};
      }
      case ASSISTANT_TOOL.Metrics: {
        const until = new Date();
        const since = new Date(until.getTime() - input.days! * 86400000);
        const groups = (await this.runs.execute(
          `SELECT r.stage,r.status,count(*)::integer AS runs,
          COALESCE(sum((rr.result->'tokenUsage'->>'inputTokens')::bigint),0)::float8 AS "inputTokens",
          COALESCE(sum((rr.result->'tokenUsage'->>'outputTokens')::bigint),0)::float8 AS "outputTokens",
          COALESCE(sum((rr.result->'tokenUsage'->>'unreportedRequests')::bigint),0)::float8 AS "unreportedRequests",
          COALESCE(sum((rr.result->>'failedToolCalls')::integer),0)::integer AS "failedToolCalls",
          count(*) FILTER (WHERE rr.id IS NULL)::integer AS "withoutResult",
          avg(EXTRACT(EPOCH FROM (r.ended_at-r.started_at)))::float8 AS "averageDurationSeconds"
          FROM execution.run r LEFT JOIN execution.run_result rr ON rr.run_id=r.id
          WHERE r.workspace_id=$1 AND r.created_at >= $2 AND r.created_at <= $3 AND ($4::uuid IS NULL OR r.environment_id=$4)
          GROUP BY r.stage,r.status ORDER BY r.stage,r.status`,
          [workspaceId, since, until, input.environmentId ?? null],
        )) as Record<string, unknown>[];
        const data = {
          since: since.toISOString(),
          until: until.toISOString(),
          environmentId: input.environmentId ?? null,
          groups,
          note: 'On-demand, run-level counts. Multiple stages can belong to the same Task. No ground-truth accuracy is available; token totals include only persisted results and provider-reported usage.',
        };
        const source: AssistantSource = {
          id: `metrics:${randomUUID()}`,
          kind: 'metrics',
          title: `Run metrics · last ${input.days} days`,
          data,
        };
        return {data: {sourceId: source.id, ...data}, sources: [source]};
      }
      case ASSISTANT_TOOL.Knowledge: {
        const rows = await this.knowledge.find({
          where: {
            environmentId: input.environmentId,
            verificationStatus: {neq: 'retired'},
            ...(input.query
              ? {
                  or: [
                    {title: {ilike: `%${input.query}%`}},
                    {content: {ilike: `%${input.query}%`}},
                  ],
                }
              : {}),
          },
          order: ['updatedAt DESC', 'id DESC'],
          limit: 10,
        });
        const sources: AssistantSource[] = rows.map(item => ({
          id: `knowledge:${item.id}:v${item.version}`,
          kind: 'knowledge',
          title: item.title,
          href: this.runHref(workspaceId, item.sourceRunId),
          data: {
            id: item.id,
            environmentId: item.environmentId,
            scopeOrigin: item.scopeOrigin,
            scopePath: item.scopePath,
            title: item.title,
            content: item.content.slice(0, 1400),
            truncated: item.content.length > 1400,
            confidence: item.confidence,
            verificationStatus: item.verificationStatus,
            lastVerifiedAt: item.lastVerifiedAt,
            version: item.version,
            sourceRunId: item.sourceRunId,
            sourceEventIds: item.sourceEventIds,
          },
        }));
        return {
          data: {
            items: sources.map(source => ({
              sourceId: source.id,
              ...source.data,
            })),
            limit: 10,
          },
          sources,
        };
      }
      default:
        throw new Error('This Assistant tool is not allowed');
    }
  }

  private runHref(workspaceId: string, runId: string) {
    return `/runs/${runId}?workspaceId=${workspaceId}`;
  }
  private runSource(
    workspaceId: string,
    id: string,
    title: string,
    data: Record<string, unknown>,
  ): AssistantSource {
    return {
      id: `run:${id}`,
      kind: 'run',
      title: title.slice(0, 200),
      href: this.runHref(workspaceId, id),
      data,
    };
  }
}
