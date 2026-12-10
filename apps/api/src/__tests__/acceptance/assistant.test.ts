/* eslint-disable @typescript-eslint/naming-convention -- Chat Completions protocol fields. */
import {afterAll, beforeAll, describe, expect, it, vi} from 'vitest';
import {randomInt, randomUUID} from 'node:crypto';
import {setupApplication} from './test-helper';
import type {RelayApplication} from '../../application';
import type {Client} from '@loopback/testlab';
import type {
  AssistantDataService,
  SessionService,
  SessionStoreService,
} from '../../services';
import type {
  AssistantConversationRepository,
  AssistantMessageRepository,
  UserRepository,
  WorkspaceRepository,
  WorkspaceMemberRepository,
  EnvironmentRepository,
  RunRepository,
  RunResultRepository,
  RunEventRepository,
  EnvironmentKnowledgeRepository,
} from '../../repositories';

function call(name: string, args: object) {
  return {
    role: 'assistant',
    content: null,
    tool_calls: [
      {
        id: randomUUID(),
        type: 'function',
        function: {name, arguments: JSON.stringify(args)},
      },
    ],
  };
}
function finish(sourceIds: string[], certainty = 'supported') {
  return call('finish', {
    answer: 'foo',
    certainty,
    uncertainties:
      certainty === 'tentative' ? ['The cause is not established.'] : [],
    sourceIds,
  });
}

describe('Workspace Assistant (acceptance)', () => {
  let app: RelayApplication, client: Client, data: AssistantDataService;
  let users: UserRepository,
    workspaces: WorkspaceRepository,
    members: WorkspaceMemberRepository,
    environments: EnvironmentRepository,
    runs: RunRepository,
    results: RunResultRepository,
    events: RunEventRepository,
    knowledge: EnvironmentKnowledgeRepository,
    conversations: AssistantConversationRepository,
    messages: AssistantMessageRepository;
  let workspaceId: string,
    foreignWorkspaceId: string,
    finnId: string,
    jakeId: string,
    finnToken: string,
    jakeToken: string,
    environmentId: string,
    foreignEnvironmentId: string,
    runId: string,
    foreignRunId: string;
  const hashes: string[] = [];
  let replies: object[] = [];
  let providerCalls = 0;
  let gate: Promise<void> | undefined;
  let providerUnavailable = false;
  let streamReply = false,
    streamClosed = false;
  const nativeFetch = globalThis.fetch;

  beforeAll(async () => {
    vi.stubEnv('AI_ASSISTANT_REQUESTS_PER_MINUTE', '100');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        providerCalls++;
        if (gate) await gate;
        if (providerUnavailable)
          return new Response('Unavailable', {status: 500});
        if (streamReply)
          return new Response(
            new ReadableStream({
              start(controller) {
                controller.enqueue(
                  new TextEncoder().encode(
                    `data: ${JSON.stringify({choices: [{delta: {tool_calls: [{index: 0, id: 'draft', function: {name: 'finish', arguments: '{"answer":"Partial draft'}}]}}]})}\n\n`,
                  ),
                );
              },
              cancel() {
                streamClosed = true;
              },
            }),
            {headers: {'Content-Type': 'text/event-stream'}},
          );
        return new Response(
          JSON.stringify({
            choices: [{message: replies.shift() ?? finish([], 'insufficient')}],
            usage: {
              prompt_tokens: 100,
              completion_tokens: 20,
              total_tokens: 120,
            },
          }),
          {status: 200},
        );
      }),
    );
    ({app, client} = await setupApplication());
    users = await app.get('repositories.UserRepository');
    workspaces = await app.get('repositories.WorkspaceRepository');
    members = await app.get('repositories.WorkspaceMemberRepository');
    environments = await app.get('repositories.EnvironmentRepository');
    runs = await app.get('repositories.RunRepository');
    results = await app.get('repositories.RunResultRepository');
    events = await app.get('repositories.RunEventRepository');
    knowledge = await app.get('repositories.EnvironmentKnowledgeRepository');
    conversations = await app.get(
      'repositories.AssistantConversationRepository',
    );
    messages = await app.get('repositories.AssistantMessageRepository');
    data = await app.get('services.AssistantDataService');
    const sessions = await app.get<SessionService>('services.SessionService');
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
    runId = (
      await runs.create({
        id: randomUUID(),
        workspaceId,
        environmentId,
        userId: finnId,
        scriptName: 'agent',
        status: 'completed',
        viewTokenHash: 'a'.repeat(64),
        agentInput: {prompt: 'foo', targetUrl: 'https://example.com/'},
      })
    ).id;
    foreignRunId = (
      await runs.create({
        id: randomUUID(),
        workspaceId: foreignWorkspaceId,
        environmentId: foreignEnvironmentId,
        userId: jakeId,
        scriptName: 'agent',
        status: 'completed',
        viewTokenHash: 'b'.repeat(64),
      })
    ).id;
    await results.create({
      runId,
      type: 'browser-test',
      status: 'passed',
      confidence: 0.8,
      result: {
        verdict: 'passed',
        summary: 'foo',
        confidence: 0.8,
        steps: [],
        observations: [],
        stopReason: 'finished',
        turns: 1,
        toolCalls: 2,
        failedToolCalls: 0,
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
    await events.create({
      runId,
      type: 'agent.evidence',
      payload: {observation: 'URL: https://example.com/\nfoo'},
    });
    await knowledge.create({
      environmentId,
      scopeOrigin: 'https://example.com',
      scopePath: '/',
      type: 'behavior',
      title: 'foo',
      content: 'bar',
      confidence: 0.8,
      verificationStatus: 'verified',
      version: 1,
      sourceRunId: runId,
      sourceEventIds: [],
    });
  });

  afterAll(async () => {
    gate = undefined;
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    try {
      if (workspaceId) {
        await conversations.deleteAll({
          workspaceId: {inq: [workspaceId, foreignWorkspaceId]},
        });
        await knowledge.deleteAll({environmentId});
        await runs.deleteAll({id: {inq: [runId, foreignRunId]}});
        await environments.deleteAll({
          id: {inq: [environmentId, foreignEnvironmentId]},
        });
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
      }
    } finally {
      await app.stop();
    }
  });

  const base = () => `/api/workspaces/${workspaceId}/assistant/conversations`;
  async function conversation(token = finnToken) {
    return (
      await client
        .post(base())
        .set('Authorization', `Bearer ${token}`)
        .send({})
        .expect(200)
    ).body.id as string;
  }

  it('requires membership and keeps conversations private even between workspace members', async () => {
    await client.get(base()).expect(401);
    await client
      .get(`/api/workspaces/${foreignWorkspaceId}/assistant/conversations`)
      .set('Authorization', `Bearer ${finnToken}`)
      .expect(404);
    const id = await conversation();
    await client
      .get(`${base()}/${id}`)
      .set('Authorization', `Bearer ${jakeToken}`)
      .expect(404);
    await client
      .post(`${base()}/${id}/messages`)
      .set('Authorization', `Bearer ${jakeToken}`)
      .send({content: 'foo', requestId: randomUUID()})
      .expect(404);
    const own = await conversation(jakeToken);
    await client
      .get(`${base()}/${own}`)
      .set('Authorization', `Bearer ${jakeToken}`)
      .expect(200);
  });

  it('scopes every tool to the workspace and rejects arbitrary tools and scope overrides', async () => {
    for (const name of [
      'executeSql',
      'httpRequest',
      'createIssue',
      'browserNavigate',
      'constructor',
      '__proto__',
    ])
      await expect(data.execute(workspaceId, finnId, name, {})).rejects.toThrow(
        'not allowed',
      );
    await expect(
      data.execute(workspaceId, finnId, 'getRun', {runId: foreignRunId}),
    ).rejects.toThrow('Run not found');
    await expect(
      data.execute(workspaceId, finnId, 'getRunMetrics', {
        workspaceId: foreignWorkspaceId,
      }),
    ).rejects.toThrow();
    await expect(
      data.execute(workspaceId, finnId, 'searchEnvironmentKnowledge', {
        environmentId: foreignEnvironmentId,
      }),
    ).rejects.toThrow('Environment not found');
    const found = await data.execute(workspaceId, finnId, 'searchRuns', {});
    expect(found.sources.map(source => source.data.id)).toEqual([runId]);
    expect(JSON.stringify(found)).not.toContain('a'.repeat(64));
    const completed = await data.execute(workspaceId, finnId, 'searchRuns', {
      status: 'completed',
    });
    expect(completed.sources.map(source => source.data.id)).toEqual([runId]);
    const failed = await data.execute(workspaceId, finnId, 'searchRuns', {
      status: 'failed',
    });
    expect(failed.sources).toEqual([]);
    expect(
      (await data.execute(workspaceId, finnId, 'getRunEvents', {runId}))
        .sources,
    ).toHaveLength(1);
    expect(
      (
        await data.execute(workspaceId, finnId, 'searchEnvironmentKnowledge', {
          environmentId,
        })
      ).sources[0].data.verificationStatus,
    ).toBe('verified');
    expect(
      (await data.execute(workspaceId, finnId, 'getRunMetrics', {})).sources[0]
        .data.groups,
    ).toMatchObject([{runs: 1, inputTokens: 100, outputTokens: 20}]);
  });

  it('persists sourced answers, rejects invented citations and replays a request without another model call', async () => {
    const id = await conversation(),
      requestId = randomUUID();
    replies = [
      call('getRun', {runId}),
      finish(['run:invented']),
      finish([`run:${runId}`]),
    ];
    const start = providerCalls;
    const response = await client
      .post(`${base()}/${id}/messages`)
      .set('Authorization', `Bearer ${finnToken}`)
      .send({content: 'foo', requestId})
      .expect(200);
    expect(response.body).toMatchObject({
      status: 'completed',
      certainty: 'supported',
      sources: [{id: `run:${runId}`}],
      metrics: {tokenUsage: {totalTokens: 360}, failedToolCalls: 1},
    });
    expect(response.body.sources[0].data).not.toHaveProperty('viewTokenHash');
    const repeated = await client
      .post(`${base()}/${id}/messages`)
      .set('Authorization', `Bearer ${finnToken}`)
      .send({content: 'foo', requestId})
      .expect(200);
    expect(repeated.body.id).toBe(response.body.id);
    await client
      .post(`${base()}/${id}/messages`)
      .set('Authorization', `Bearer ${finnToken}`)
      .send({content: 'bar', requestId})
      .expect(409);
    expect(providerCalls - start).toBe(3);
    const detail = await client
      .get(`${base()}/${id}`)
      .set('Authorization', `Bearer ${finnToken}`)
      .expect(200);
    expect(detail.body.messages).toHaveLength(2);
  });

  it('does not provide a second concurrent answer and exposes pending activity for polling', async () => {
    const id = await conversation(),
      requestId = randomUUID();
    let release!: () => void;
    gate = new Promise<void>(resolve => {
      release = resolve;
    });
    replies = [finish([], 'insufficient')];
    const before = providerCalls;
    const pending = client
      .post(`${base()}/${id}/messages`)
      .set('Authorization', `Bearer ${finnToken}`)
      .send({content: 'foo', requestId})
      .then(response => response);
    try {
      for (let count = 0; count < 100 && providerCalls === before; count++)
        await new Promise(resolve => setTimeout(resolve, 10));
      expect(providerCalls).toBe(before + 1);
      const detail = await client
        .get(`${base()}/${id}`)
        .set('Authorization', `Bearer ${finnToken}`)
        .expect(200);
      expect(detail.body.messages.at(-1).status).toBe('pending');
      await client
        .post(`${base()}/${id}/messages`)
        .set('Authorization', `Bearer ${finnToken}`)
        .send({content: 'bar', requestId: randomUUID()})
        .expect(409);
      await client
        .post(`${base()}/${id}/messages`)
        .set('Authorization', `Bearer ${finnToken}`)
        .send({content: 'foo', requestId})
        .expect(200);
    } finally {
      gate = undefined;
      release();
    }
    expect((await pending).status).toBe(200);
    expect(providerCalls).toBe(before + 1);
  });

  it('persists provider failure as an incomplete answer with unknown usage', async () => {
    const id = await conversation();
    providerUnavailable = true;
    try {
      const response = await client
        .post(`${base()}/${id}/messages`)
        .set('Authorization', `Bearer ${finnToken}`)
        .send({content: 'foo', requestId: randomUUID()})
        .expect(200);
      expect(response.body).toMatchObject({
        status: 'failed',
        sources: [],
        metrics: {tokenUsage: {unreportedRequests: 1}},
      });
      expect(response.body.certainty).toBeNull();
    } finally {
      providerUnavailable = false;
    }
  });

  it('stops data access and response delivery if membership is revoked while answering', async () => {
    const id = await conversation();
    let release!: () => void;
    gate = new Promise<void>(resolve => {
      release = resolve;
    });
    replies = [call('getRun', {runId})];
    const before = providerCalls;
    const pending = client
      .post(`${base()}/${id}/messages`)
      .set('Authorization', `Bearer ${finnToken}`)
      .send({content: 'foo', requestId: randomUUID()})
      .then(response => response);
    try {
      for (let count = 0; count < 100 && providerCalls === before; count++)
        await new Promise(resolve => setTimeout(resolve, 10));
      expect(providerCalls).toBe(before + 1);
      await members.deleteAll({workspaceId, userId: finnId});
      gate = undefined;
      release();
      expect((await pending).status).toBe(404);
      expect(providerCalls).toBe(before + 1);
      await client
        .get(`${base()}/${id}`)
        .set('Authorization', `Bearer ${finnToken}`)
        .expect(404);
    } finally {
      gate = undefined;
      release();
      await members.create({workspaceId, userId: finnId, role: 'admin'});
    }
  });

  it('streams a provisional draft and stops it without resurrecting the response', async () => {
    const id = await conversation(),
      requestId = randomUUID();
    streamReply = true;
    streamClosed = false;
    const pending = client
      .post(`${base()}/${id}/messages`)
      .set('Authorization', `Bearer ${finnToken}`)
      .send({content: 'foo', requestId})
      .then(response => response);
    try {
      await vi.waitFor(async () => {
        const detail = await client
          .get(`${base()}/${id}`)
          .set('Authorization', `Bearer ${finnToken}`);
        expect(detail.body.messages.at(-1)?.content).toBe('Partial draft');
      });
      const stream = await nativeFetch(
        `${app.restServer.url}${base()}/${id}/activity`,
        {headers: {Authorization: `Bearer ${finnToken}`}},
      );
      expect(stream.headers.get('content-type')).toContain('text/event-stream');
      const reader = stream.body!.getReader();
      const packet = await reader.read();
      expect(new TextDecoder().decode(packet.value)).toContain(
        'event: message',
      );
      await reader.cancel();
      await client
        .post(`${base()}/${id}/stop`)
        .set('Authorization', `Bearer ${finnToken}`)
        .send({})
        .expect(204);
      const response = await pending;
      expect(response.body).toMatchObject({
        status: 'cancelled',
        content: 'Partial draft',
        sources: [],
      });
      expect(streamClosed).toBe(true);
    } finally {
      streamReply = false;
    }
  });

  it('renames and removes only the creator’s conversations', async () => {
    const id = await conversation();
    await client
      .patch(`${base()}/${id}`)
      .set('Authorization', `Bearer ${jakeToken}`)
      .send({title: 'bar'})
      .expect(404);
    await client
      .delete(`${base()}/${id}`)
      .set('Authorization', `Bearer ${jakeToken}`)
      .expect(404);
    await client
      .post(`${base()}/${id}/stop`)
      .set('Authorization', `Bearer ${jakeToken}`)
      .send({})
      .expect(404);
    await client
      .patch(`${base()}/${id}`)
      .set('Authorization', `Bearer ${finnToken}`)
      .send({title: 'bar'})
      .expect(204);
    expect(
      (
        await client
          .get(`${base()}/${id}`)
          .set('Authorization', `Bearer ${finnToken}`)
      ).body.conversation.title,
    ).toBe('bar');
    await client
      .delete(`${base()}/${id}`)
      .set('Authorization', `Bearer ${finnToken}`)
      .expect(204);
    await client
      .get(`${base()}/${id}`)
      .set('Authorization', `Bearer ${finnToken}`)
      .expect(404);
  });

  it('recovers interrupted responses without repeating model requests and enforces the question rate limit', async () => {
    const id = await conversation();
    await conversations.updateById(id, {
      leaseToken: randomUUID(),
      leaseExpiresAt: new Date(Date.now() - 1000),
    });
    await messages.create({
      conversationId: id,
      requestId: randomUUID(),
      role: 'assistant',
      status: 'pending',
    });
    const detail = await client
      .get(`${base()}/${id}`)
      .set('Authorization', `Bearer ${finnToken}`)
      .expect(200);
    expect(detail.body.messages[0]).toMatchObject({status: 'failed'});
    vi.stubEnv('AI_ASSISTANT_REQUESTS_PER_MINUTE', '1');
    await client
      .post(`${base()}/${id}/messages`)
      .set('Authorization', `Bearer ${finnToken}`)
      .send({content: 'foo', requestId: randomUUID()})
      .expect(429);
  });
});
