import {authenticate} from '@loopback/authentication';
import {inject, service} from '@loopback/core';
import {
  del,
  get,
  HttpErrors,
  param,
  patch,
  post,
  requestBody,
  Response,
  RestBindings,
} from '@loopback/rest';
import {SecurityBindings, securityId, UserProfile} from '@loopback/security';
import {z} from 'zod';
import {authorizeIam, IAM_ACTION, IAM_RESOURCE_TYPE} from '../authorization';
import {TestScheduleService} from '../services/test-schedule.service';
import {GeneralTestingService} from '../services/general-testing.service';
import {IssueCandidateService} from '../services/issue-candidate.service';

const runInput = z
  .object({
    environmentId: z.uuid(),
    instructions: z.string().trim().max(4000).optional(),
  })
  .strict();

@authenticate('session')
export class GeneralTestingController {
  constructor(
    @service(TestScheduleService) private schedules: TestScheduleService,
    @service(GeneralTestingService) private testing: GeneralTestingService,
    @service(IssueCandidateService) private candidates: IssueCandidateService,
  ) {}

  @authorizeIam(IAM_ACTION.ScheduleRead, IAM_RESOURCE_TYPE.Workspace)
  @get('/api/workspaces/{workspaceId}/test-schedules')
  listSchedules(
    @param.path.string('workspaceId', {schema: {format: 'uuid'}})
    workspaceId: string,
    @inject(SecurityBindings.USER) user: UserProfile,
  ) {
    return this.schedules.list(workspaceId, user[securityId]);
  }

  @authorizeIam(IAM_ACTION.ScheduleManage, IAM_RESOURCE_TYPE.Workspace)
  @post('/api/workspaces/{workspaceId}/test-schedules')
  createSchedule(
    @param.path.string('workspaceId', {schema: {format: 'uuid'}})
    workspaceId: string,
    @requestBody() body: object,
    @inject(SecurityBindings.USER) user: UserProfile,
  ) {
    return this.schedules.save(workspaceId, user[securityId], body);
  }

  @authorizeIam(IAM_ACTION.ScheduleManage, IAM_RESOURCE_TYPE.Workspace)
  @patch('/api/workspaces/{workspaceId}/test-schedules/{scheduleId}')
  updateSchedule(
    @param.path.string('workspaceId', {schema: {format: 'uuid'}})
    workspaceId: string,
    @param.path.string('scheduleId', {schema: {format: 'uuid'}})
    scheduleId: string,
    @requestBody() body: object,
    @inject(SecurityBindings.USER) user: UserProfile,
  ) {
    return this.schedules.save(workspaceId, user[securityId], body, scheduleId);
  }

  @authorizeIam(IAM_ACTION.ScheduleManage, IAM_RESOURCE_TYPE.Workspace)
  @del('/api/workspaces/{workspaceId}/test-schedules/{scheduleId}')
  async deleteSchedule(
    @param.path.string('workspaceId', {schema: {format: 'uuid'}})
    workspaceId: string,
    @param.path.string('scheduleId', {schema: {format: 'uuid'}})
    scheduleId: string,
    @inject(SecurityBindings.USER) user: UserProfile,
  ): Promise<void> {
    await this.schedules.remove(workspaceId, user[securityId], scheduleId);
  }

  @authorizeIam(IAM_ACTION.GeneralTestRead, IAM_RESOURCE_TYPE.Workspace)
  @get('/api/workspaces/{workspaceId}/general-tests')
  list(
    @param.path.string('workspaceId', {schema: {format: 'uuid'}})
    workspaceId: string,
    @inject(SecurityBindings.USER) user: UserProfile,
  ) {
    return this.testing.list(workspaceId, user[securityId]);
  }

  @authorizeIam(IAM_ACTION.RunCreate, IAM_RESOURCE_TYPE.Workspace)
  @post('/api/workspaces/{workspaceId}/general-tests', {
    responses: {'202': {description: 'General test queued'}},
  })
  async runNow(
    @param.path.string('workspaceId', {schema: {format: 'uuid'}})
    workspaceId: string,
    @requestBody() body: object,
    @inject(SecurityBindings.USER) user: UserProfile,
    @inject(RestBindings.Http.RESPONSE) response: Response,
  ) {
    const input = runInput.safeParse(body);
    if (!input.success)
      throw new HttpErrors.UnprocessableEntity(
        input.error.issues.map(issue => issue.message).join('; '),
      );

    const task = await this.testing.runNow(
      workspaceId,
      user[securityId],
      input.data.environmentId,
      input.data.instructions,
    );
    response.status(202);
    return task;
  }

  @authorizeIam(IAM_ACTION.GeneralTestRead, IAM_RESOURCE_TYPE.Workspace)
  @get('/api/workspaces/{workspaceId}/general-tests/{taskId}')
  get(
    @param.path.string('workspaceId', {schema: {format: 'uuid'}})
    workspaceId: string,
    @param.path.string('taskId', {schema: {format: 'uuid'}}) taskId: string,
    @inject(SecurityBindings.USER) user: UserProfile,
  ) {
    return this.testing.detail(workspaceId, taskId, user[securityId]);
  }

  @authorizeIam(IAM_ACTION.TaskCancel, IAM_RESOURCE_TYPE.Task, 1)
  @post('/api/workspaces/{workspaceId}/general-tests/{taskId}/cancel')
  async cancel(
    @param.path.string('workspaceId', {schema: {format: 'uuid'}})
    workspaceId: string,
    @param.path.string('taskId', {schema: {format: 'uuid'}}) taskId: string,
    @inject(SecurityBindings.USER) user: UserProfile,
  ): Promise<void> {
    await this.testing.cancel(workspaceId, taskId, user[securityId]);
  }

  @authorizeIam(IAM_ACTION.CandidateReview, IAM_RESOURCE_TYPE.Workspace)
  @patch(
    '/api/workspaces/{workspaceId}/general-tests/{taskId}/candidates/{candidateId}',
  )
  decide(
    @param.path.string('workspaceId', {schema: {format: 'uuid'}})
    workspaceId: string,
    @param.path.string('taskId', {schema: {format: 'uuid'}}) taskId: string,
    @param.path.string('candidateId', {schema: {format: 'uuid'}})
    candidateId: string,
    @requestBody() body: object,
    @inject(SecurityBindings.USER) user: UserProfile,
  ) {
    return this.candidates.decide(
      workspaceId,
      taskId,
      candidateId,
      user[securityId],
      body,
    );
  }
}
