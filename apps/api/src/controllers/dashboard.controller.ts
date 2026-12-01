import {authenticate} from '@loopback/authentication';
import {inject, service} from '@loopback/core';
import {get, param, post, requestBody} from '@loopback/rest';
import {SecurityBindings, securityId, UserProfile} from '@loopback/security';
import {authorizeIam, IAM_ACTION, IAM_RESOURCE_TYPE} from '../authorization';
import {DashboardMetricService} from '../services/dashboard-metric.service';
import {DashboardInsightService} from '../services/dashboard-insight.service';

@authenticate('session')
export class DashboardController {
  constructor(
    @service(DashboardMetricService) private metrics: DashboardMetricService,
    @service(DashboardInsightService) private insights: DashboardInsightService,
  ) {}

  @authorizeIam(IAM_ACTION.DashboardRead, IAM_RESOURCE_TYPE.Workspace)
  @get('/api/workspaces/{workspaceId}/dashboard')
  read(
    @param.path.string('workspaceId', {schema: {format: 'uuid'}})
    workspaceId: string,
    @inject(SecurityBindings.USER) user: UserProfile,
    @param.query.number('days', {
      schema: {type: 'integer', enum: [1, 7, 30, 90]},
    })
    days = 7,
    @param.query.string('environmentId', {schema: {format: 'uuid'}})
    environmentId?: string,
  ) {
    return this.metrics.read(
      workspaceId,
      user[securityId],
      days,
      environmentId,
    );
  }

  @authorizeIam(IAM_ACTION.DashboardRead, IAM_RESOURCE_TYPE.Workspace)
  @get('/api/workspaces/{workspaceId}/dashboard/insights')
  list(
    @param.path.string('workspaceId', {schema: {format: 'uuid'}})
    workspaceId: string,
    @inject(SecurityBindings.USER) user: UserProfile,
    @param.query.string('environmentId', {schema: {format: 'uuid'}})
    environmentId?: string,
  ) {
    return this.insights.list(workspaceId, user[securityId], environmentId);
  }

  @authorizeIam(IAM_ACTION.DashboardRead, IAM_RESOURCE_TYPE.Workspace)
  @get('/api/workspaces/{workspaceId}/dashboard/insights/{insightId}')
  detail(
    @param.path.string('workspaceId', {schema: {format: 'uuid'}})
    workspaceId: string,
    @param.path.string('insightId', {schema: {format: 'uuid'}})
    insightId: string,
    @inject(SecurityBindings.USER) user: UserProfile,
  ) {
    return this.insights.detail(workspaceId, user[securityId], insightId);
  }

  @authorizeIam(IAM_ACTION.InsightGenerate, IAM_RESOURCE_TYPE.Workspace)
  @post('/api/workspaces/{workspaceId}/dashboard/insights')
  generate(
    @param.path.string('workspaceId', {schema: {format: 'uuid'}})
    workspaceId: string,
    @inject(SecurityBindings.USER) user: UserProfile,
    @requestBody() body: object,
  ) {
    return this.insights.generate(workspaceId, user[securityId], body);
  }

  @authorizeIam(IAM_ACTION.InsightPublish, IAM_RESOURCE_TYPE.Workspace)
  @post('/api/workspaces/{workspaceId}/dashboard/insights/{insightId}/approve')
  approve(
    @param.path.string('workspaceId', {schema: {format: 'uuid'}})
    workspaceId: string,
    @param.path.string('insightId', {schema: {format: 'uuid'}})
    insightId: string,
    @inject(SecurityBindings.USER) user: UserProfile,
    @requestBody() body: object,
  ) {
    return this.insights.approve(
      workspaceId,
      user[securityId],
      insightId,
      body,
    );
  }
}
