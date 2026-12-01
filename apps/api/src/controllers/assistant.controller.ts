import {authenticate} from '@loopback/authentication';
import {inject, service} from '@loopback/core';
import {
  get,
  patch,
  del,
  post,
  param,
  requestBody,
  Response,
  RestBindings,
} from '@loopback/rest';
import {SecurityBindings, securityId, UserProfile} from '@loopback/security';
import {authorizeIam, IAM_ACTION, IAM_RESOURCE_TYPE} from '../authorization';
import {AssistantService} from '../services/assistant.service';

@authenticate('session')
export class AssistantController {
  constructor(
    @service(AssistantService) private assistant: AssistantService,
    @inject(RestBindings.Http.RESPONSE) private response: Response,
  ) {}

  @authorizeIam(IAM_ACTION.AssistantUse, IAM_RESOURCE_TYPE.Workspace)
  @get('/api/workspaces/{workspaceId}/assistant/conversations')
  list(
    @param.path.string('workspaceId', {schema: {format: 'uuid'}})
    workspaceId: string,
    @inject(SecurityBindings.USER) user: UserProfile,
  ) {
    this.response.setHeader('Cache-Control', 'no-store');
    return this.assistant.list(workspaceId, user[securityId]);
  }

  @authorizeIam(IAM_ACTION.AssistantUse, IAM_RESOURCE_TYPE.Workspace)
  @post('/api/workspaces/{workspaceId}/assistant/conversations')
  create(
    @param.path.string('workspaceId', {schema: {format: 'uuid'}})
    workspaceId: string,
    @requestBody() body: object,
    @inject(SecurityBindings.USER) user: UserProfile,
  ) {
    this.response.setHeader('Cache-Control', 'no-store');
    return this.assistant.create(workspaceId, user[securityId], body);
  }

  @authorizeIam(IAM_ACTION.AssistantUse, IAM_RESOURCE_TYPE.Workspace)
  @get('/api/workspaces/{workspaceId}/assistant/conversations/{conversationId}')
  detail(
    @param.path.string('workspaceId', {schema: {format: 'uuid'}})
    workspaceId: string,
    @param.path.string('conversationId', {schema: {format: 'uuid'}})
    conversationId: string,
    @inject(SecurityBindings.USER) user: UserProfile,
  ) {
    this.response.setHeader('Cache-Control', 'no-store');
    return this.assistant.detail(workspaceId, user[securityId], conversationId);
  }

  @authorizeIam(IAM_ACTION.AssistantUse, IAM_RESOURCE_TYPE.Workspace)
  @post(
    '/api/workspaces/{workspaceId}/assistant/conversations/{conversationId}/messages',
  )
  send(
    @param.path.string('workspaceId', {schema: {format: 'uuid'}})
    workspaceId: string,
    @param.path.string('conversationId', {schema: {format: 'uuid'}})
    conversationId: string,
    @requestBody() body: object,
    @inject(SecurityBindings.USER) user: UserProfile,
  ) {
    this.response.setHeader('Cache-Control', 'no-store');
    return this.assistant.send(
      workspaceId,
      user[securityId],
      conversationId,
      body,
    );
  }
  @authorizeIam(IAM_ACTION.AssistantUse, IAM_RESOURCE_TYPE.Workspace)
  @post(
    '/api/workspaces/{workspaceId}/assistant/conversations/{conversationId}/stop',
  )
  async stop(
    @param.path.string('workspaceId', {schema: {format: 'uuid'}})
    workspaceId: string,
    @param.path.string('conversationId', {schema: {format: 'uuid'}})
    conversationId: string,
    @inject(SecurityBindings.USER) user: UserProfile,
  ): Promise<void> {
    await this.assistant.stop(workspaceId, user[securityId], conversationId);
    this.response.status(204);
  }

  @authorizeIam(IAM_ACTION.AssistantUse, IAM_RESOURCE_TYPE.Workspace)
  @patch(
    '/api/workspaces/{workspaceId}/assistant/conversations/{conversationId}',
  )
  async rename(
    @param.path.string('workspaceId', {schema: {format: 'uuid'}})
    workspaceId: string,
    @param.path.string('conversationId', {schema: {format: 'uuid'}})
    conversationId: string,
    @requestBody() body: object,
    @inject(SecurityBindings.USER) user: UserProfile,
  ): Promise<void> {
    await this.assistant.rename(
      workspaceId,
      user[securityId],
      conversationId,
      body,
    );
    this.response.status(204);
  }

  @authorizeIam(IAM_ACTION.AssistantUse, IAM_RESOURCE_TYPE.Workspace)
  @del('/api/workspaces/{workspaceId}/assistant/conversations/{conversationId}')
  async remove(
    @param.path.string('workspaceId', {schema: {format: 'uuid'}})
    workspaceId: string,
    @param.path.string('conversationId', {schema: {format: 'uuid'}})
    conversationId: string,
    @inject(SecurityBindings.USER) user: UserProfile,
  ): Promise<void> {
    await this.assistant.remove(workspaceId, user[securityId], conversationId);
    this.response.status(204);
  }

  @authorizeIam(IAM_ACTION.AssistantUse, IAM_RESOURCE_TYPE.Workspace)
  @get(
    '/api/workspaces/{workspaceId}/assistant/conversations/{conversationId}/activity',
  )
  async activity(
    @param.path.string('workspaceId', {schema: {format: 'uuid'}})
    workspaceId: string,
    @param.path.string('conversationId', {schema: {format: 'uuid'}})
    conversationId: string,
    @inject(SecurityBindings.USER) user: UserProfile,
  ): Promise<Response> {
    await this.assistant.detail(workspaceId, user[securityId], conversationId);
    this.response.setHeader('Content-Type', 'text/event-stream');
    this.response.setHeader('Cache-Control', 'no-store');
    this.response.setHeader('X-Accel-Buffering', 'no');
    this.response.flushHeaders();
    const sent = new Map<string, string>();
    let closed = false,
      reading = false;
    const update = async () => {
      if (closed || reading) return;
      reading = true;
      try {
        const detail = await this.assistant.detail(
          workspaceId,
          user[securityId],
          conversationId,
        );
        for (const message of detail.messages) {
          const data = JSON.stringify(message);
          if (sent.get(message.id) !== data && !closed) {
            this.response.write(`event: message\ndata: ${data}\n\n`);
            sent.set(message.id, data);
          }
        }
      } catch {
        if (!closed) this.response.write('event: unavailable\ndata: {}\n\n');
        this.response.end();
      } finally {
        reading = false;
      }
    };
    const timer = setInterval(() => {
      update().catch(() => this.response.destroy());
    }, 350);
    const heartbeat = setInterval(() => {
      if (!closed) this.response.write(': heartbeat\n\n');
    }, 12000);
    this.response.on('close', () => {
      closed = true;
      clearInterval(timer);
      clearInterval(heartbeat);
    });
    update().catch(() => this.response.destroy());
    return this.response;
  }
}
