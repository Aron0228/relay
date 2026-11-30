import {BindingScope, inject, lifeCycleObserver, service} from '@loopback/core';
import {IsolationLevel, repository} from '@loopback/repository';
import {
  TestScheduleRepository,
  TaskRepository,
  EnvironmentRepository,
  GithubRepositoryRepository,
} from '../repositories';
import {IAM_ACTION} from '../authorization';
import {IamAuthorizationService} from './iam-authorization.service';
import {nextScheduleDate} from './test-schedule.service';
import {generalTestLimits} from '../ai/general-testing';
import {
  WORKER_SERVICE_OPTIONS_BINDING_KEY,
  WorkerServiceOptions,
} from './worker.service';

export const GENERAL_TEST_SCHEDULER_SERVICE_BINDING_KEY =
  'services.GeneralTestSchedulerService';

@lifeCycleObserver('general-test-scheduler', {scope: BindingScope.SINGLETON})
export class GeneralTestSchedulerService {
  private timer?: ReturnType<typeof setInterval>;
  private pending?: Promise<void>;
  constructor(
    @repository(TestScheduleRepository)
    private schedules: TestScheduleRepository,
    @repository(TaskRepository) private tasks: TaskRepository,
    @repository(EnvironmentRepository)
    private environments: EnvironmentRepository,
    @repository(GithubRepositoryRepository)
    private repositories: GithubRepositoryRepository,
    @service(IamAuthorizationService)
    private authorization: IamAuthorizationService,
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
            'General test scheduling failed',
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
    clearInterval(this.timer);
    await this.pending;
  }

  async tick() {
    const due = await this.schedules.find({
      where: {
        enabled: true,
        deletedAt: {eq: null as unknown as Date},
        nextRunAt: {lte: new Date()},
      },
      order: ['nextRunAt ASC'],
      limit: 50,
    });
    for (const item of due) await this.dispatch(item.id);
  }

  private async dispatch(id: string) {
    const snapshot = await this.schedules.findById(id);
    const transaction = await this.schedules.beginTransaction(
      IsolationLevel.READ_COMMITTED,
    );
    const options = {transaction};
    try {
      await this.schedules.execute(
        'SELECT id FROM auth.workspace WHERE id=$1 FOR UPDATE',
        [snapshot.workspaceId],
        options,
      );
      await this.schedules.execute(
        'SELECT id FROM execution.test_schedule WHERE id=$1 FOR UPDATE',
        [id],
        options,
      );
      const schedule = await this.schedules.findById(id, undefined, options);
      if (
        !schedule.enabled ||
        schedule.deletedAt ||
        new Date(schedule.nextRunAt).getTime() > Date.now()
      ) {
        await transaction.commit();
        return;
      }
      const occurrence = schedule.nextRunAt;
      const nextRunAt = nextScheduleDate(schedule.cron, schedule.timezone);
      let error: string | null = null;
      try {
        await this.authorization.workspace(
          schedule.workspaceId,
          schedule.createdBy,
          IAM_ACTION.ScheduleManage,
          transaction,
        );
        await this.authorization.workspace(
          schedule.workspaceId,
          schedule.createdBy,
          IAM_ACTION.RunCreate,
          transaction,
        );
        const environment = await this.environments.findOne(
          {
            where: {
              id: schedule.environmentId,
              workspaceId: schedule.workspaceId,
              deletedAt: {eq: null as unknown as Date},
            },
          },
          options,
        );
        const connected =
          environment?.repositoryId &&
          (await this.repositories.findOne(
            {
              where: {
                id: environment.repositoryId,
                workspaceId: schedule.workspaceId,
                disconnectedAt: {eq: null as unknown as Date},
              },
            },
            options,
          ));
        if (!environment?.baseUrl || !connected)
          throw new Error(
            'The scheduled environment needs a concrete URL and an active repository',
          );
        const active = await this.tasks.findOne(
          {where: {scheduleId: id, endedAt: {eq: null as unknown as Date}}},
          options,
        );
        if (!active)
          await this.tasks.create(
            {
              kind: 'general_testing',
              workspaceId: schedule.workspaceId,
              environmentId: environment.id,
              repositoryId: connected.id,
              requestedBy: schedule.createdBy,
              scheduleId: id,
              scheduledFor: occurrence,
              targetUrl: environment.baseUrl,
              issueTitle: schedule.name,
              issueBody: schedule.instructions,
              status: 'pending',
              feedbackStatus: 'sent',
              generalState: {
                phase: 'planning',
                limits: generalTestLimits(),
                processedRuns: [],
                reservedTokens: 0,
              },
            },
            options,
          );
      } catch (failure) {
        error = (failure as Error).message;
      }
      await this.schedules.updateById(
        id,
        {
          nextRunAt,
          lastRunAt: occurrence,
          lastError: error,
          updatedAt: new Date(),
        },
        options,
      );
      await transaction.commit();
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  }
}
