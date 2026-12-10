import {Client} from '@loopback/testlab';
import {randomInt, randomUUID} from 'node:crypto';
import {afterAll, beforeAll, describe, expect, it, vi} from 'vitest';
import {setupApplication} from './test-helper';
import type {RelayApplication} from '../../application';
import type {
  Environment,
  GithubInstallation,
  GithubRepository,
  Run,
  Task,
} from '../../models';
import type {AgentResult} from '../../ai/types';
import type {
  EnvironmentRepository,
  GithubInstallationRepository,
  GithubRepositoryRepository,
  IssueCandidateRepository,
  RunEventRepository,
  RunRepository,
  RunResultRepository,
  TaskRepository,
  TestScheduleRepository,
  UserRepository,
  WorkspaceMemberRepository,
  WorkspaceRepository,
} from '../../repositories';
import type {
  GeneralTestingService,
  GeneralTestSchedulerService,
  GithubAppService,
  GithubConnectionService,
  IssuePublicationService,
  SessionService,
  SessionStoreService,
  WorkerService,
} from '../../services';

describe('Scheduled general testing (acceptance)', () => {
  let app: RelayApplication, client: Client;
  let schedules: TestScheduleRepository,
    tasks: TaskRepository,
    runs: RunRepository,
    results: RunResultRepository,
    events: RunEventRepository,
    candidates: IssueCandidateRepository;
  let users: UserRepository,
    workspaces: WorkspaceRepository,
    members: WorkspaceMemberRepository,
    environments: EnvironmentRepository,
    repositories: GithubRepositoryRepository,
    installations: GithubInstallationRepository;
  let scheduler: GeneralTestSchedulerService,
    testing: GeneralTestingService,
    publications: IssuePublicationService;
  let github: GithubAppService;
  let environment: Environment,
    installation: GithubInstallation,
    connectedRepository: GithubRepository;
  let workspaceId: string,
    foreignWorkspaceId: string,
    finnId: string,
    jakeId: string;
  let finnToken: string, jakeToken: string;
  const hashes: string[] = [];
  const scheduleIds: string[] = [];
  let completedTask: Task;
  let dispatches: ReturnType<typeof vi.spyOn>;

  beforeAll(async () => {
    ({app, client} = await setupApplication());
    users = await app.get('repositories.UserRepository');
    workspaces = await app.get('repositories.WorkspaceRepository');
    members = await app.get('repositories.WorkspaceMemberRepository');
    environments = await app.get('repositories.EnvironmentRepository');
    installations = await app.get('repositories.GithubInstallationRepository');
    repositories = await app.get('repositories.GithubRepositoryRepository');
    schedules = await app.get('repositories.TestScheduleRepository');
    tasks = await app.get('repositories.TaskRepository');
    runs = await app.get('repositories.RunRepository');
    results = await app.get('repositories.RunResultRepository');
    events = await app.get('repositories.RunEventRepository');
    candidates = await app.get('repositories.IssueCandidateRepository');
    scheduler = await app.get('services.GeneralTestSchedulerService');
    testing = await app.get('services.GeneralTestingService');
    publications = await app.get('services.IssuePublicationService');
    github = await app.get('services.GithubAppService');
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
    const first = await sessions.create(finn);
    const second = await sessions.create(jake);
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
    environment = await environments.create({
      workspaceId,
      name: 'foo',
      baseUrl: 'https://example.com/',
    });
    installation = await installations.create({
      workspaceId,
      githubId: randomInt(100000000, 2000000000),
      accountLogin: 'foo',
      connectedBy: finnId,
    });
    connectedRepository = await repositories.create({
      workspaceId,
      installationId: installation.id,
      githubId: randomInt(100000000, 2000000000),
      fullName: 'foo/bar',
      defaultEnvironmentId: environment.id,
    });
    await environments.updateById(environment.id, {
      repositoryId: connectedRepository.id,
    });
    const connections = await app.get<GithubConnectionService>(
      'services.GithubConnectionService',
    );
    vi.spyOn(connections, 'targetForTask').mockResolvedValue({
      repository: connectedRepository,
      installation,
      environment: {
        id: environment.id,
        name: environment.name,
        baseUrl: environment.baseUrl!,
      },
      fullName: 'foo/bar',
      targetUrl: 'https://example.com/',
    });
    dispatches = vi
      .spyOn(
        await app.get<WorkerService>('services.WorkerService'),
        'enqueueRecordedRun',
      )
      .mockResolvedValue();
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    try {
      if (workspaceId) {
        await candidates.deleteAll({workspaceId});
        await runs.deleteAll({workspaceId});
        await tasks.deleteAll({workspaceId});
        await schedules.deleteAll({workspaceId});
        if (connectedRepository)
          await repositories.deleteById(connectedRepository.id);
        if (installation) await installations.deleteById(installation.id);
        if (environment) await environments.deleteById(environment.id);
        await members.deleteAll({workspaceId});
        await workspaces.deleteAll({
          id: {inq: [workspaceId, foreignWorkspaceId]},
        });
      }
      const store = await app.get<SessionStoreService>(
        'services.SessionStoreService',
      );
      for (const hash of hashes) await store.delete(hash);
      await users.deleteAll({id: {inq: [finnId, jakeId]}});
    } finally {
      await app?.stop();
    }
  });

  async function createSchedule() {
    const response = await client
      .post(`/api/workspaces/${workspaceId}/test-schedules`)
      .set('Authorization', `Bearer ${finnToken}`)
      .send({
        name: 'foo',
        environmentId: environment.id,
        cron: '0 2 * * *',
        timezone: 'Europe/Budapest',
        instructions: 'Inspect the contact form',
        enabled: true,
      })
      .expect(200);
    scheduleIds.push(response.body.id);
    return response.body.id as string;
  }

  async function dueTask() {
    const id = await createSchedule();
    await schedules.updateById(id, {nextRunAt: new Date(Date.now() - 60000)});
    await Promise.all([scheduler.tick(), scheduler.tick()]);
    const stored = await tasks.find({where: {scheduleId: id}});
    expect(stored).toHaveLength(1);
    return stored[0];
  }

  async function planningRun(taskId: string) {
    return (await runs.findOne({where: {taskId, stage: 'general_planning'}}))!;
  }

  async function finishPlanning(run: Run) {
    const result: AgentResult = {
      verdict: 'passed',
      summary: 'Inspect the contact form',
      confidence: 0,
      steps: [],
      observations: ['/'],
      stopReason: 'finished',
      turns: 1,
      toolCalls: 1,
      model: 'foo',
      promptVersion: 'general-plan-v4',
      tokenUsage: {
        inputTokens: 100,
        outputTokens: 30,
        totalTokens: 130,
        reportedRequests: 1,
        unreportedRequests: 0,
      },
      generalPlan: {
        summary: 'Inspect the contact form',
        taskCount: 1,
        areas: [
          {
            title: 'Contact form',
            path: '/',
            features: [{path: '/', label: 'Send'}],
            instruction:
              'Check the visible contact form and its success message.',
          },
        ],
      },
    };
    await results.create({
      runId: run.id,
      type: 'general-planning',
      status: result.verdict,
      confidence: 0,
      result,
    });
    await runs.updateById(run.id, {status: 'completed', endedAt: new Date()});
  }

  async function finish(run: Run, verified = false, failed = false) {
    const id = randomUUID();
    await events.create({
      id,
      runId: run.id,
      type: 'agent.evidence',
      payload: {
        sourceEventId: id,
        observation:
          'URL: https://example.com/\nButton Send\nSubmission failed',
      },
    });
    const result: AgentResult = {
      verdict: failed ? 'inconclusive' : 'reproduced',
      summary:
        'The contact form shows an error instead of the promised confirmation.',
      confidence: failed ? 0 : 0.8,
      steps: [],
      observations: [],
      stopReason: failed ? 'provider_error' : 'finished',
      turns: 2,
      toolCalls: 2,
      model: 'foo',
      promptVersion: 'foo',
      tokenUsage: {
        inputTokens: 100,
        outputTokens: 20,
        totalTokens: 120,
        reportedRequests: 1,
        unreportedRequests: 0,
      },
      reproduction: {
        preconditions: ['Open the form'],
        steps: [
          {
            number: 1,
            ...(verified ? {sourceStepNumber: 1} : {}),
            action: 'Click Send after completing required fields',
            expectedBehavior: 'A confirmation message appears',
            actualBehavior: 'An error appears',
            sourceEventIds: [id],
          },
        ],
        expectedBehavior: 'A confirmation message appears',
        actualBehavior: 'An error appears',
        sourceEventIds: [id],
      },
    };
    await runs.updateById(run.id, {
      status: failed ? 'failed' : 'completed',
      endedAt: new Date(),
    });
    await results.create({
      runId: run.id,
      type: verified ? 'candidate-verification' : 'general-discovery',
      status: result.verdict,
      confidence: result.confidence,
      result,
    });
  }

  it('requires admin access to schedules and hides other workspaces', async () => {
    await client
      .get(`/api/workspaces/${workspaceId}/test-schedules`)
      .expect(401);
    await client
      .get(`/api/workspaces/${workspaceId}/test-schedules`)
      .set('Authorization', `Bearer ${jakeToken}`)
      .expect(200);
    await client
      .post(`/api/workspaces/${workspaceId}/test-schedules`)
      .set('Authorization', `Bearer ${jakeToken}`)
      .send({})
      .expect(403);
    await client
      .get(`/api/workspaces/${foreignWorkspaceId}/test-schedules`)
      .set('Authorization', `Bearer ${finnToken}`)
      .expect(404);
    await client
      .post(`/api/workspaces/${workspaceId}/test-schedules`)
      .set('Authorization', `Bearer ${finnToken}`)
      .send({
        name: 'foo',
        environmentId: environment.id,
        cron: 'bad',
        timezone: 'bad',
        instructions: 'foo',
        enabled: true,
      })
      .expect(422);
  });

  it('queues an unscheduled general test for a member and starts planning it', async () => {
    const url = `/api/workspaces/${workspaceId}/general-tests`;
    const auth = `Bearer ${jakeToken}`;
    await client.post(url).send({environmentId: environment.id}).expect(401);
    await client
      .post(url)
      .set('Authorization', auth)
      .send({environmentId: randomUUID()})
      .expect(404);
    const {count} = await schedules.count({workspaceId});
    const response = await client
      .post(url)
      .set('Authorization', auth)
      .send({
        environmentId: environment.id,
        instructions: 'Inspect the contact form',
      })
      .expect(202);
    const id = response.body.id as string;

    try {
      const task = await tasks.findById(id);
      expect(task).toMatchObject({
        requestedBy: jakeId,
        environmentId: environment.id,
        status: 'pending',
        issueBody: 'Inspect the contact form',
      });
      expect(task.scheduleId ?? null).toBeNull();
      expect(task.scheduledFor ?? null).toBeNull();
      expect(await schedules.count({workspaceId})).toEqual({count});
      await testing.tick();
      expect(
        await runs.findOne({where: {taskId: id, stage: 'general_planning'}}),
      ).toMatchObject({status: 'queued'});
    } finally {
      await runs.deleteAll({taskId: id});
      await tasks.deleteById(id);
    }
  });

  it('deduplicates due occurrences and skips overlapping tasks', async () => {
    const task = await dueTask();
    await schedules.updateById(task.scheduleId!, {
      nextRunAt: new Date(Date.now() - 60000),
    });
    await scheduler.tick();
    expect(
      await tasks.find({where: {scheduleId: task.scheduleId!}}),
    ).toHaveLength(1);
    await tasks.updateById(task.id, {
      status: 'cancelled',
      cancelRequested: true,
      endedAt: new Date(),
    });
    await schedules.updateById(task.scheduleId!, {enabled: false});
  });

  it('queues planning and coverage tasks together and independently verifies a persisted candidate', async () => {
    completedTask = await dueTask();
    dispatches.mockClear();
    await testing.tick();
    const planning = await planningRun(completedTask.id);
    expect(planning.status).toBe('queued');
    expect(dispatches).toHaveBeenCalledWith(planning.id);
    await testing.tick();
    expect(
      await runs.count({taskId: completedTask.id, stage: 'general_planning'}),
    ).toEqual({count: 1});
    await finishPlanning(planning);
    await testing.tick();
    expect(
      (await tasks.findById(completedTask.id)).generalState?.taskCount,
    ).toBe(1);
    await testing.tick();
    const discovery = await runs.findOne({
      where: {taskId: completedTask.id, stage: 'general_discovery'},
    });
    expect(discovery).toBeTruthy();
    expect(discovery?.agentInput?.prompt).toContain('Send');
    expect(discovery?.agentInput?.prompt).toContain('success message');
    expect(dispatches).toHaveBeenCalledWith(discovery?.id);
    await finish(discovery!);
    await testing.tick();
    const candidate = await candidates.findOne({
      where: {taskId: completedTask.id},
    });
    expect(candidate?.verificationStatus).toBe('pending');
    expect(candidate?.decision).toBe('pending');
    expect(candidate?.verificationRunId).not.toBe(discovery!.id);
    const verification = await runs.findById(candidate!.verificationRunId!);
    expect(dispatches).toHaveBeenCalledWith(verification.id);
    await finish(verification, true);
    await testing.tick();
    expect((await candidates.findById(candidate!.id)).verificationStatus).toBe(
      'confirmed',
    );
    const task = await tasks.findById(completedTask.id);
    expect(task.status).toBe('completed');
    expect(task.outcome).toBe('failed');
    await client
      .get(`/api/workspaces/${workspaceId}/general-tests/${task.id}`)
      .set('Authorization', `Bearer ${jakeToken}`)
      .expect(200)
      .expect(response => {
        expect(response.body.metrics.totalTokens).toBe(370);
        expect(JSON.stringify(response.body)).not.toContain('viewTokenHash');
      });
  });

  it('requires explicit admin approval and reconciles an existing GitHub issue without another POST', async () => {
    const candidate = (await candidates.findOne({
      where: {taskId: completedTask.id},
    }))!;
    const path = `/api/workspaces/${workspaceId}/general-tests/${completedTask.id}/candidates/${candidate.id}`;
    await client
      .patch(path)
      .set('Authorization', `Bearer ${jakeToken}`)
      .send({accept: true})
      .expect(403);
    await publications.tick();
    expect((await candidates.findById(candidate.id)).publicationStatus).toBe(
      'pending',
    );
    await client
      .patch(path)
      .set('Authorization', `Bearer ${finnToken}`)
      .send({accept: true, title: 'foo', description: 'bar'})
      .expect(200);
    const find = vi.spyOn(github, 'findCandidateIssue').mockResolvedValue({
      number: 123,
      url: 'https://github.com/foo/bar/issues/123',
    });
    const create = vi.spyOn(github, 'createIssue').mockResolvedValue({
      number: 124,
      url: 'https://github.com/foo/bar/issues/124',
    });
    try {
      await Promise.all([publications.tick(), publications.tick()]);
      expect(create).not.toHaveBeenCalled();
      expect((await candidates.findById(candidate.id)).githubNumber).toBe(123);
      await client
        .patch(path)
        .set('Authorization', `Bearer ${finnToken}`)
        .send({accept: true})
        .expect(409);
    } finally {
      find.mockRestore();
      create.mockRestore();
    }
  });

  it('does not repeat a GitHub create request after an uncertain response', async () => {
    const original = (await candidates.findOne({
      where: {taskId: completedTask.id},
    }))!;
    const candidate = await candidates.create({
      ...original.toJSON(),
      id: undefined,
      fingerprint: randomUUID(),
      githubNumber: null,
      githubUrl: null,
      publicationStatus: 'pending',
      publicationAttempts: 0,
      publicationNextAttemptAt: new Date(),
      publicationUncertain: false,
    });
    const find = vi
      .spyOn(github, 'findCandidateIssue')
      .mockResolvedValue(undefined);
    const create = vi
      .spyOn(github, 'createIssue')
      .mockRejectedValue(new Error('Connection closed'));

    try {
      await publications.tick();
      expect(
        (await candidates.findById(candidate.id)).publicationUncertain,
      ).toBe(true);
      await candidates.updateById(candidate.id, {
        publicationNextAttemptAt: new Date(),
      });
      await publications.tick();
      expect(create).toHaveBeenCalledTimes(1);
      expect((await candidates.findById(candidate.id)).publicationStatus).toBe(
        'failed',
      );
      find.mockResolvedValue({
        number: 125,
        url: 'https://github.com/foo/bar/issues/125',
      });
      await candidates.updateById(candidate.id, {
        publicationNextAttemptAt: new Date(),
      });
      await publications.tick();
      expect((await candidates.findById(candidate.id)).publicationStatus).toBe(
        'published',
      );
      expect(create).toHaveBeenCalledTimes(1);
    } finally {
      find.mockRestore();
      create.mockRestore();
    }
  });

  it('does not turn provider failure in verification into a confirmed issue', async () => {
    const task = await dueTask();
    await testing.tick();
    await finishPlanning(await planningRun(task.id));
    await testing.tick();
    await testing.tick();
    const discovery = (await runs.findOne({
      where: {taskId: task.id, stage: 'general_discovery'},
    }))!;
    await finish(discovery);
    await testing.tick();
    const candidate = (await candidates.findOne({where: {taskId: task.id}}))!;
    await finish(await runs.findById(candidate.verificationRunId!), true, true);
    await testing.tick();
    expect((await candidates.findById(candidate.id)).verificationStatus).toBe(
      'inconclusive',
    );
    await client
      .patch(
        `/api/workspaces/${workspaceId}/general-tests/${task.id}/candidates/${candidate.id}`,
      )
      .set('Authorization', `Bearer ${finnToken}`)
      .send({accept: true})
      .expect(409);
  });

  it('fails closed when the planner is unavailable and can pause or remove schedules', async () => {
    const task = await dueTask();
    await testing.tick();
    await runs.updateById((await planningRun(task.id)).id, {
      status: 'failed',
      endedAt: new Date(),
      error: 'The planner could not inspect the landing page',
    });
    await testing.tick();
    expect((await tasks.findById(task.id)).outcome).toBe('inconclusive');
    const id = await createSchedule();
    await client
      .delete(`/api/workspaces/${workspaceId}/test-schedules/${id}`)
      .set('Authorization', `Bearer ${finnToken}`)
      .expect(204);
    expect((await schedules.findById(id)).enabled).toBe(false);
  });
});
