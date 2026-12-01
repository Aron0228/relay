/* eslint-disable @typescript-eslint/naming-convention -- PostgreSQL and Chat Completions protocol fields. */
import {afterAll, beforeAll, describe, expect, it, vi} from 'vitest';
import {randomInt, randomUUID} from 'node:crypto';
import {setupApplication} from './test-helper';
import type {RelayApplication} from '../../application';
import type {Client} from '@loopback/testlab';
import type {
  DashboardMetricService,
  DashboardInsightService,
  SessionService,
  SessionStoreService,
  GithubConnectionService,
  GithubAppService,
} from '../../services';
import type {
  UserRepository,
  WorkspaceRepository,
  WorkspaceMemberRepository,
  EnvironmentRepository,
  RunRepository,
  RunResultRepository,
  GithubInstallationRepository,
  GithubRepositoryRepository,
} from '../../repositories';

describe('Daily dashboard and sourced insights (acceptance)', () => {
  let app: RelayApplication, client: Client;
  let users: UserRepository,
    workspaces: WorkspaceRepository,
    members: WorkspaceMemberRepository,
    environments: EnvironmentRepository,
    runs: RunRepository,
    results: RunResultRepository;
  let metrics: DashboardMetricService, insights: DashboardInsightService;
  let workspaceId: string,
    foreignWorkspaceId: string,
    environmentId: string,
    foreignEnvironmentId: string;
  let finnId: string, jakeId: string, finnToken: string, jakeToken: string;
  let insightId: string;
  const hashes: string[] = [],
    evidence: string[] = [];
  let replies: object[] = [],
    calls = 0;
  const base = () => `/api/workspaces/${workspaceId}/dashboard`;
  const date = (daysAgo: number) =>
    new Date(
      Date.parse(new Date().toISOString().slice(0, 10)) -
        daysAgo * 86400000 +
        3600000,
    );
  const tool = (name: string, args: object) => ({
    role: 'assistant',
    content: null,
    tool_calls: [
      {
        id: randomUUID(),
        type: 'function',
        function: {name, arguments: JSON.stringify(args)},
      },
    ],
  });

  async function run(
    daysAgo: number,
    status: 'completed' | 'failed' = 'completed',
    foreign = false,
    stage?: string,
  ) {
    const row = await runs.create({
      id: randomUUID(),
      workspaceId: foreign ? foreignWorkspaceId : workspaceId,
      environmentId: foreign ? foreignEnvironmentId : environmentId,
      userId: foreign ? jakeId : finnId,
      scriptName: 'agent',
      status,
      viewTokenHash: 'a'.repeat(64),
      createdAt: date(daysAgo),
      startedAt: date(daysAgo),
      endedAt: new Date(date(daysAgo).getTime() + 10000),
      ...(stage ? {stage: stage as 'general_planning'} : {}),
      agentInput: {prompt: 'foo', targetUrl: 'https://example.com/'},
    });

    await results.create({
      runId: row.id,
      type: 'issue-reproduction',
      status: 'reproduced',
      confidence: 0.8,
      result: {
        verdict: 'reproduced',
        summary: 'foo',
        confidence: 0.8,
        steps: [],
        observations: [],
        stopReason: 'finished',
        turns: 1,
        toolCalls: 2,
        failedToolCalls: 1,
        model: 'foo',
        promptVersion: 'foo',
        tokenUsage: {
          inputTokens: 100,
          outputTokens: 20,
          totalTokens: 120,
          reportedRequests: 1,
          unreportedRequests: 0,
        },
      },
    });
    return row.id;
  }

  beforeAll(async () => {
    ({app, client} = await setupApplication());
    users = await app.get('repositories.UserRepository');
    workspaces = await app.get('repositories.WorkspaceRepository');
    members = await app.get('repositories.WorkspaceMemberRepository');
    environments = await app.get('repositories.EnvironmentRepository');
    runs = await app.get('repositories.RunRepository');
    results = await app.get('repositories.RunResultRepository');
    metrics = await app.get('services.DashboardMetricService');
    insights = await app.get('services.DashboardInsightService');
    const finn = await users.create({
      username: 'Finn',
      githubId: randomInt(100000000, 2000000000),
    });
    const jake = await users.create({
      username: 'Jake',
      githubId: randomInt(100000000, 2000000000),
    });
    finnId = finn.id;
    jakeId = jake.id;
    const sessions = await app.get<SessionService>('services.SessionService');
    const first = await sessions.create(finn),
      second = await sessions.create(jake);
    finnToken = first.token;
    jakeToken = second.token;
    hashes.push(first.session.tokenHash, second.session.tokenHash);
    workspaceId = (await workspaces.create({name: 'foo', createdBy: finnId}))
      .id;
    foreignWorkspaceId = (
      await workspaces.create({name: 'bar', createdBy: jakeId})
    ).id;
    await members.create({workspaceId, userId: finnId, role: 'admin'});
    await members.create({workspaceId, userId: jakeId, role: 'member'});
    await members.create({
      workspaceId: foreignWorkspaceId,
      userId: jakeId,
      role: 'admin',
    });
    environmentId = (
      await environments.create({
        workspaceId,
        name: 'foo',
        baseUrl: 'https://example.com/',
      })
    ).id;
    foreignEnvironmentId = (
      await environments.create({
        workspaceId: foreignWorkspaceId,
        name: 'bar',
        baseUrl: 'https://example.com/',
      })
    ).id;
    evidence.push(await run(1), await run(1, 'failed'));
    await run(8);
    await run(0);
    await run(1, 'completed', true);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        calls++;
        const message = replies.shift();
        if (!message) throw new Error('Unexpected model request');
        return new Response(
          JSON.stringify({
            choices: [{message}],
            usage: {
              prompt_tokens: 100,
              completion_tokens: 20,
              total_tokens: 120,
            },
          }),
          {headers: {'content-type': 'application/json'}},
        );
      }),
    );
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    try {
      for (const table of ['insight', 'daily_metric', 'dashboard_refresh'])
        await runs.execute(
          `DELETE FROM analytics.${table} WHERE workspace_id=ANY($1::uuid[])`,
          [[workspaceId, foreignWorkspaceId]],
        );
      await runs.deleteAll({
        workspaceId: {inq: [workspaceId, foreignWorkspaceId]},
      });
      await environments.deleteAll({
        workspaceId: {inq: [workspaceId, foreignWorkspaceId]},
      });
      const repositories = await app.get<GithubRepositoryRepository>(
        'repositories.GithubRepositoryRepository',
      );
      await repositories.deleteAll({workspaceId});
      const installations = await app.get<GithubInstallationRepository>(
        'repositories.GithubInstallationRepository',
      );
      await installations.deleteAll({workspaceId});
      await members.deleteAll({
        workspaceId: {inq: [workspaceId, foreignWorkspaceId]},
      });
      await workspaces.deleteAll({
        id: {inq: [workspaceId, foreignWorkspaceId]},
      });
      const store = await app.get<SessionStoreService>(
        'services.SessionStoreService',
      );
      for (const hash of hashes) await store.delete(hash);
      await users.deleteAll({id: {inq: [finnId, jakeId]}});
    } finally {
      await app.stop();
    }
  });

  it('persists complete UTC days and distinguishes execution failures from product findings', async () => {
    const response = await client
      .get(base())
      .set('Authorization', `Bearer ${finnToken}`)
      .query({days: 7, environmentId})
      .expect(200);
    expect(response.body.days).toHaveLength(7);
    expect(response.body.totals).toMatchObject({
      runs: 2,
      failed: 1,
      findings: 2,
      conclusive: 2,
      inputTokens: 200,
      outputTokens: 40,
      failedToolCalls: 2,
      durationSeconds: 20,
    });
    expect(response.body.previous.runs).toBe(1);
    expect(response.body.until).toBe(new Date().toISOString().slice(0, 10));
    expect(response.body.note).toContain('accuracy');
    const original = response.body.sourceId;
    await run(2);
    const same = await metrics.read(workspaceId, finnId, 7, environmentId);
    expect(same.sourceId).toBe(original);
    expect(same.totals.runs).toBe(2);
  });

  it('supports a single complete UTC day with the preceding day as baseline', async () => {
    const response = await client
      .get(base())
      .set('Authorization', `Bearer ${finnToken}`)
      .query({days: 1, environmentId})
      .expect(200);

    expect(response.body.days).toHaveLength(1);
    expect(response.body.totals.runs).toBe(2);
    expect(response.body.previous.runs).toBe(0);
    expect(
      Date.parse(response.body.until) - Date.parse(response.body.since),
    ).toBe(86400000);
  });

  it('rejects foreign environments, workspace access and member publication', async () => {
    await client
      .get(base())
      .set('Authorization', `Bearer ${finnToken}`)
      .query({environmentId: foreignEnvironmentId})
      .expect(404);
    await client
      .get(`/api/workspaces/${foreignWorkspaceId}/dashboard`)
      .set('Authorization', `Bearer ${finnToken}`)
      .expect(404);
    await client
      .post(`${base()}/insights/${randomUUID()}/approve`)
      .set('Authorization', `Bearer ${jakeToken}`)
      .send({approve: true, title: 'foo', description: 'bar'})
      .expect(403);
    await client.get(base()).expect(401);
  });

  it('uses the restricted Assistant, stores traceable evidence and deduplicates generation', async () => {
    const snapshot = await metrics.read(workspaceId, finnId, 7, environmentId);
    replies = [
      tool('getDashboardMetrics', {environmentId, days: 7}),
      tool('getRun', {runId: evidence[0]}),
      tool('getRun', {runId: evidence[1]}),
      tool('finish', {
        answer: 'A repeated foo was observed. Its cause is uncertain.',
        certainty: 'tentative',
        uncertainties: ['The cause is not established.'],
        sourceIds: [snapshot.sourceId, ...evidence.map(id => `run:${id}`)],
      }),
    ];
    const body = {environmentId, days: 7, requestId: randomUUID()};
    const response = await client
      .post(`${base()}/insights`)
      .set('Authorization', `Bearer ${finnToken}`)
      .send(body)
      .expect(200);
    expect(response.body).toMatchObject({
      status: 'completed',
      publishable: true,
      publicationStatus: 'unapproved',
      answer: {certainty: 'tentative'},
    });
    expect(response.body.answer.sources).toHaveLength(3);
    insightId = response.body.id;
    const firstCalls = calls;
    const again = await insights.generate(workspaceId, finnId, body);
    expect(again.id).toBe(response.body.id);
    expect(calls).toBe(firstCalls);
    await client
      .post(`${base()}/insights/${again.id}/approve`)
      .set('Authorization', `Bearer ${finnToken}`)
      .send({title: 'foo', description: 'bar'})
      .expect(422);
    await runs.execute(
      'UPDATE analytics.dashboard_refresh SET through_day=through_day-1 WHERE workspace_id=$1',
      [workspaceId],
    );
    const refreshed = await metrics.read(workspaceId, finnId, 7, environmentId);
    expect(refreshed.totals.runs).toBe(3);
    expect(
      (await metrics.read(workspaceId, finnId, 1, environmentId)).previous.runs,
    ).toBe(1);
    expect(
      (await insights.detail(workspaceId, finnId, again.id)).snapshot.totals
        .runs,
    ).toBe(2);
  });
  it('publishes only after admin approval and reconciles an uncertain POST without duplicating the issue', async () => {
    const installations = await app.get<GithubInstallationRepository>(
      'repositories.GithubInstallationRepository',
    );
    const repositories = await app.get<GithubRepositoryRepository>(
      'repositories.GithubRepositoryRepository',
    );
    const installation = await installations.create({
      githubId: randomInt(100000000, 2000000000),
      workspaceId,
      accountLogin: 'foo',
      connectedBy: finnId,
    });
    const repository = await repositories.create({
      githubId: randomInt(100000000, 2000000000),
      workspaceId,
      installationId: installation.id,
      fullName: 'foo/bar',
    });
    await environments.updateById(environmentId, {repositoryId: repository.id});
    const environment = Object.assign(
      await environments.findById(environmentId),
      {baseUrl: 'https://example.com/'},
    );
    const connections = await app.get<GithubConnectionService>(
      'services.GithubConnectionService',
    );
    const github = await app.get<GithubAppService>('services.GithubAppService');
    vi.spyOn(connections, 'resolveTarget').mockResolvedValue({
      installation,
      repository,
      environment,
      fullName: 'foo/bar',
      targetUrl: 'https://example.com/',
    });
    const find = vi
      .spyOn(github, 'findCandidateIssue')
      .mockResolvedValue(undefined);
    const create = vi
      .spyOn(github, 'createIssue')
      .mockRejectedValue(new Error('Connection interrupted after sending'));

    await insights.tick();
    expect(create).not.toHaveBeenCalled();
    await client
      .post(`${base()}/insights/${insightId}/approve`)
      .set('Authorization', `Bearer ${finnToken}`)
      .send({approve: true, title: 'foo', description: 'bar'})
      .expect(200);
    expect(create).not.toHaveBeenCalled();
    await insights.tick();
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][3]).toContain(`relay-insight:${insightId}`);
    expect(create.mock.calls[0][3]).toContain(evidence[0]);
    expect(
      (await insights.detail(workspaceId, finnId, insightId)).publicationStatus,
    ).toBe('failed');

    await runs.execute(
      'UPDATE analytics.insight SET publication_next_attempt_at=now() WHERE id=$1',
      [insightId],
    );
    await insights.tick();
    expect(create).toHaveBeenCalledTimes(1);
    find.mockResolvedValue({
      number: 1,
      url: 'https://github.com/foo/bar/issues/1',
    });
    await runs.execute(
      'UPDATE analytics.insight SET publication_next_attempt_at=now() WHERE id=$1',
      [insightId],
    );
    await insights.tick();
    expect(
      (await insights.detail(workspaceId, finnId, insightId)).githubUrl,
    ).toBe('https://github.com/foo/bar/issues/1');
    expect(create).toHaveBeenCalledTimes(1);
  });
});
