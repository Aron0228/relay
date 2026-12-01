import {BindingScope, injectable, service} from '@loopback/core';
import {IsolationLevel, repository} from '@loopback/repository';
import {HttpErrors} from '@loopback/rest';
import {parseExpression} from 'cron-parser';
import {z} from 'zod';
import {IAM_ACTION} from '../authorization';
import {
  TestScheduleRepository,
  GithubRepositoryRepository,
} from '../repositories';
import {WorkspaceService} from './workspace.service';
import {IamAuthorizationService} from './iam-authorization.service';

export const TEST_SCHEDULE_SERVICE_BINDING_KEY = 'services.TestScheduleService';
export const scheduleInputSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    environmentId: z.uuid(),
    cron: z.string().trim().min(1).max(100),
    timezone: z.string().min(1).max(100),
    instructions: z.string().trim().min(1).max(4000),
    enabled: z.boolean(),
  })
  .strict();
export type ScheduleInput = z.infer<typeof scheduleInputSchema>;

export function nextScheduleDate(
  cron: string,
  timezone: string,
  after = new Date(),
): Date {
  try {
    if (cron.split(/\s+/).length !== 5)
      throw new Error('Use a five-field cron expression');
    new Intl.DateTimeFormat('en', {timeZone: timezone}).format(after);
    return parseExpression(cron, {tz: timezone, currentDate: after})
      .next()
      .toDate();
  } catch {
    throw new HttpErrors.UnprocessableEntity(
      'Use a valid five-field cron expression and IANA timezone',
    );
  }
}

@injectable({scope: BindingScope.SINGLETON})
export class TestScheduleService {
  constructor(
    @repository(TestScheduleRepository)
    private schedules: TestScheduleRepository,
    @repository(GithubRepositoryRepository)
    private repositories: GithubRepositoryRepository,
    @service(WorkspaceService) private workspaces: WorkspaceService,
    @service(IamAuthorizationService)
    private authorization: IamAuthorizationService,
  ) {}

  async list(workspaceId: string, userId: string) {
    await this.authorization.workspace(
      workspaceId,
      userId,
      IAM_ACTION.ScheduleRead,
    );
    return this.schedules.find({
      where: {workspaceId, deletedAt: {eq: null as unknown as Date}},
      order: ['createdAt DESC'],
    });
  }

  async save(workspaceId: string, userId: string, body: unknown, id?: string) {
    await this.authorization.workspace(
      workspaceId,
      userId,
      IAM_ACTION.ScheduleManage,
    );
    const parsed = scheduleInputSchema.safeParse(body);
    if (!parsed.success)
      throw new HttpErrors.UnprocessableEntity(
        parsed.error.issues.map(issue => issue.message).join('; '),
      );
    const data = parsed.data;
    const nextRunAt = nextScheduleDate(data.cron, data.timezone);
    const transaction = await this.schedules.beginTransaction(
      IsolationLevel.READ_COMMITTED,
    );
    const options = {transaction};

    try {
      await this.schedules.execute(
        'SELECT id FROM auth.workspace WHERE id=$1 FOR UPDATE',
        [workspaceId],
        options,
      );
      await this.authorization.workspace(
        workspaceId,
        userId,
        IAM_ACTION.ScheduleManage,
        transaction,
      );
      const environment = await this.workspaces.environment(
        workspaceId,
        userId,
        data.environmentId,
      );
      const connected =
        environment.repositoryId &&
        (await this.repositories.findOne({
          where: {
            id: environment.repositoryId,
            workspaceId,
            disconnectedAt: {eq: null as unknown as Date},
          },
        }));

      if (!connected)
        throw new HttpErrors.UnprocessableEntity(
          'Connect this environment to a GitHub repository before scheduling tests',
        );
      if (id) {
        await this.schedules.execute(
          'SELECT id FROM execution.test_schedule WHERE id=$1 FOR UPDATE',
          [id],
          options,
        );
        const existing = await this.schedules.findOne(
          {
            where: {id, workspaceId, deletedAt: {eq: null as unknown as Date}},
          },
          options,
        );
        if (!existing) throw new HttpErrors.NotFound('Schedule not found');
        await this.schedules.updateById(
          id,
          {
            ...data,
            nextRunAt,
            lastError: null,
            updatedAt: new Date(),
          },
          options,
        );
        await transaction.commit();
        return await this.schedules.findById(id);
      }

      const schedule = await this.schedules.create(
        {
          ...data,
          workspaceId,
          createdBy: userId,
          nextRunAt,
        },
        options,
      );
      await transaction.commit();
      return schedule;
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async remove(workspaceId: string, userId: string, id: string) {
    await this.authorization.workspace(
      workspaceId,
      userId,
      IAM_ACTION.ScheduleManage,
    );
    const transaction = await this.schedules.beginTransaction(
      IsolationLevel.READ_COMMITTED,
    );
    const options = {transaction};

    try {
      await this.schedules.execute(
        'SELECT id FROM auth.workspace WHERE id=$1 FOR UPDATE',
        [workspaceId],
        options,
      );
      await this.authorization.workspace(
        workspaceId,
        userId,
        IAM_ACTION.ScheduleManage,
        transaction,
      );
      const {count} = await this.schedules.updateAll(
        {enabled: false, deletedAt: new Date(), updatedAt: new Date()},
        {id, workspaceId, deletedAt: {eq: null as unknown as Date}},
        options,
      );
      if (!count) throw new HttpErrors.NotFound('Schedule not found');
      await transaction.commit();
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  }
}
