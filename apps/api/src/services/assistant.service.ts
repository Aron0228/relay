import {BindingScope, injectable, service} from '@loopback/core';
import {IsolationLevel, repository} from '@loopback/repository';
import {HttpErrors} from '@loopback/rest';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {
  AssistantConversationRepository,
  AssistantMessageRepository,
} from '../repositories';
import {AssistantMessage} from '../models';
import {IAM_ACTION} from '../authorization';
import {IamAuthorizationService} from './iam-authorization.service';
import {AssistantDataService} from './assistant-data.service';
import {answerWithAssistant} from '../ai/assistant-agent';
import {OpenAiCompatibleProvider} from '../ai/openai-compatible.provider';
import {positiveInteger} from '../ai/config';

export const ASSISTANT_SERVICE_BINDING_KEY = 'services.AssistantService';
const questionSchema = z
  .object({
    content: z.string().trim().min(1).max(4000),
    requestId: z.string().regex(/^[a-zA-Z0-9_-]{16,80}$/),
  })
  .strict();
const createSchema = z
  .object({title: z.string().trim().min(1).max(160).optional()})
  .strict();

@injectable({scope: BindingScope.SINGLETON})
export class AssistantService {
  private readonly active = new Map<string, AbortController>();
  constructor(
    @repository(AssistantConversationRepository)
    private conversations: AssistantConversationRepository,
    @repository(AssistantMessageRepository)
    private messages: AssistantMessageRepository,
    @service(IamAuthorizationService)
    private authorization: IamAuthorizationService,
    @service(AssistantDataService) private data: AssistantDataService,
  ) {}

  private async requireConversation(
    workspaceId: string,
    userId: string,
    id: string,
  ) {
    await this.authorization.workspace(
      workspaceId,
      userId,
      IAM_ACTION.AssistantUse,
    );
    const conversation = await this.conversations.findOne({
      where: {
        id,
        workspaceId,
        userId,
        deletedAt: {eq: null as unknown as Date},
      },
    });
    if (!conversation) throw new HttpErrors.NotFound('Conversation not found');
    return conversation;
  }

  async list(workspaceId: string, userId: string) {
    await this.authorization.workspace(
      workspaceId,
      userId,
      IAM_ACTION.AssistantUse,
    );
    return this.conversations.find({
      where: {workspaceId, userId, deletedAt: {eq: null as unknown as Date}},
      fields: {id: true, title: true, createdAt: true, updatedAt: true},
      order: ['updatedAt DESC', 'id DESC'],
      limit: 50,
    });
  }

  async create(workspaceId: string, userId: string, body: unknown) {
    await this.authorization.workspace(
      workspaceId,
      userId,
      IAM_ACTION.AssistantUse,
    );
    const parsed = createSchema.safeParse(body);
    if (!parsed.success)
      throw new HttpErrors.UnprocessableEntity(
        'Provide an optional conversation title of up to 160 characters',
      );
    const transaction = await this.conversations.beginTransaction(
      IsolationLevel.READ_COMMITTED,
    );
    const options = {transaction};

    try {
      await this.conversations.execute(
        'SELECT id FROM auth.workspace WHERE id=$1 FOR UPDATE',
        [workspaceId],
        options,
      );
      await this.authorization.workspace(
        workspaceId,
        userId,
        IAM_ACTION.AssistantUse,
        transaction,
      );
      const count = await this.conversations.count(
        {
          workspaceId,
          userId,
          createdAt: {gte: new Date(Date.now() - 86400000)},
        },
        options,
      );
      if (count.count >= 50)
        throw new HttpErrors.TooManyRequests(
          'Too many new conversations today',
        );
      const conversation = await this.conversations.create(
        {workspaceId, userId, title: parsed.data.title ?? 'New conversation'},
        options,
      );
      await transaction.commit();
      return {
        id: conversation.id,
        title: conversation.title,
        createdAt: conversation.createdAt,
        updatedAt: conversation.updatedAt,
      };
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async detail(workspaceId: string, userId: string, id: string) {
    const conversation = await this.requireConversation(
      workspaceId,
      userId,
      id,
    );
    if (
      conversation.leaseExpiresAt &&
      new Date(conversation.leaseExpiresAt).getTime() <= Date.now()
    ) {
      const transaction = await this.conversations.beginTransaction(
        IsolationLevel.READ_COMMITTED,
      );
      try {
        await this.conversations.execute(
          'SELECT id FROM assistant.conversation WHERE id=$1 FOR UPDATE',
          [id],
          {transaction},
        );
        const current = await this.conversations.findById(id, undefined, {
          transaction,
        });
        if (
          current.leaseExpiresAt &&
          new Date(current.leaseExpiresAt).getTime() <= Date.now()
        ) {
          await this.messages.updateAll(
            {
              status: 'failed',
              content:
                'The Assistant response was interrupted. Send the question again to retry.',
              completedAt: new Date(),
            },
            {conversationId: id, role: 'assistant', status: 'pending'},
            {transaction},
          );
          await this.conversations.updateById(
            id,
            {leaseToken: null, leaseExpiresAt: null},
            {transaction},
          );
        }
        await transaction.commit();
      } catch (error) {
        await transaction.rollback();
        throw error;
      }
    }
    const messages = await this.messages.find({
      where: {conversationId: id},
      order: ['createdAt DESC', 'id DESC'],
      limit: 40,
    });
    return {
      conversation: {id, title: conversation.title},
      messages: messages.reverse(),
      historyLimit: 40,
    };
  }

  async send(
    workspaceId: string,
    userId: string,
    id: string,
    body: unknown,
  ): Promise<AssistantMessage> {
    await this.requireConversation(workspaceId, userId, id);
    const parsed = questionSchema.safeParse(body);
    if (!parsed.success)
      throw new HttpErrors.UnprocessableEntity(
        'Provide a question of up to 4000 characters and a unique requestId',
      );
    const {content, requestId} = parsed.data;
    const token = randomUUID();
    const timeoutMs =
      Math.min(180, positiveInteger('AI_ASSISTANT_TIMEOUT_SECONDS', 90)) * 1000;
    const transaction = await this.conversations.beginTransaction(
      IsolationLevel.READ_COMMITTED,
    );
    const options = {transaction};
    let reply: AssistantMessage;

    try {
      await this.conversations.execute(
        'SELECT id FROM auth.workspace WHERE id=$1 FOR UPDATE',
        [workspaceId],
        options,
      );
      await this.authorization.workspace(
        workspaceId,
        userId,
        IAM_ACTION.AssistantUse,
        transaction,
      );
      await this.conversations.execute(
        'SELECT id FROM assistant.conversation WHERE id=$1 FOR UPDATE',
        [id],
        options,
      );
      const conversation = await this.conversations.findOne(
        {
          where: {
            id,
            workspaceId,
            userId,
            deletedAt: {eq: null as unknown as Date},
          },
        },
        options,
      );
      if (!conversation)
        throw new HttpErrors.NotFound('Conversation not found');
      const existing = await this.messages.findOne(
        {where: {conversationId: id, requestId, role: 'assistant'}},
        options,
      );
      if (existing) {
        const question = await this.messages.findOne(
          {where: {conversationId: id, requestId, role: 'user'}},
          options,
        );
        if (question?.content !== content)
          throw new HttpErrors.Conflict(
            'This requestId already belongs to another question',
          );
        await transaction.commit();
        return existing;
      }
      const busy = await this.conversations.findOne(
        {where: {workspaceId, userId, leaseExpiresAt: {gt: new Date()}}},
        options,
      );
      if (busy)
        throw new HttpErrors.Conflict(
          'Wait for the current Assistant response to finish',
        );
      const recent = (await this.messages.execute(
        `SELECT count(*)::integer AS count FROM assistant.message m JOIN assistant.conversation c ON c.id=m.conversation_id WHERE c.workspace_id=$1 AND c.user_id=$2 AND m.role='user' AND m.created_at > now()-interval '1 minute'`,
        [workspaceId, userId],
        options,
      )) as {count: number}[];
      if (
        recent[0].count >=
        positiveInteger('AI_ASSISTANT_REQUESTS_PER_MINUTE', 6)
      )
        throw new HttpErrors.TooManyRequests(
          'Too many Assistant questions. Try again shortly.',
        );
      await this.messages.updateAll(
        {
          status: 'failed',
          content: 'The previous response was interrupted.',
          completedAt: new Date(),
        },
        {conversationId: id, role: 'assistant', status: 'pending'},
        options,
      );
      await this.conversations.updateById(
        id,
        {
          leaseToken: token,
          leaseExpiresAt: new Date(Date.now() + timeoutMs + 30000),
          updatedAt: new Date(),
          ...(conversation.title === 'New conversation'
            ? {title: content.replace(/\s+/g, ' ').slice(0, 100)}
            : {}),
        },
        options,
      );
      await this.messages.create(
        {
          conversationId: id,
          requestId,
          role: 'user',
          status: 'completed',
          content,
        },
        options,
      );
      reply = await this.messages.create(
        {
          conversationId: id,
          requestId,
          role: 'assistant',
          status: 'pending',
          createdAt: new Date(Date.now() + 1),
        },
        options,
      );
      await transaction.commit();
    } catch (error) {
      await transaction.rollback();
      throw error;
    }

    const cancellation = new AbortController();
    this.active.set(id, cancellation);
    const monitor = setInterval(() => {
      this.conversations
        .findById(id)
        .then(current => {
          if (current.leaseToken !== token || current.deletedAt)
            cancellation.abort();
        })
        .catch(() => cancellation.abort());
    }, 500);
    monitor.unref();
    let lastDraftAt = 0;

    try {
      const previous = await this.messages.find({
        where: {
          conversationId: id,
          requestId: {neq: requestId},
          status: 'completed',
        },
        order: ['createdAt DESC', 'id DESC'],
        limit: 6,
      });
      const history = previous.reverse().map(message => ({
        role: message.role,
        content: message.content.slice(0, 900),
        sources: message.sources?.slice(0, 8).map(source => ({
          id: source.id,
          kind: source.kind,
          title: source.title,
        })),
      }));
      const result = await answerWithAssistant(
        new OpenAiCompatibleProvider(),
        content,
        history,
        async (name, args) => {
          const current = await this.conversations.findById(id);
          if (
            current.leaseToken !== token ||
            new Date(current.leaseExpiresAt!).getTime() <= Date.now()
          )
            throw new Error('The Assistant response is no longer active');
          return this.data.execute(workspaceId, userId, name, args);
        },
        async (traces, metrics) => {
          const update = await this.messages.updateAll(
            {toolCalls: traces, metrics},
            {id: reply.id, status: 'pending'},
          );
          if (!update.count)
            throw new Error('The Assistant response is no longer active');
        },
        AbortSignal.any([cancellation.signal, AbortSignal.timeout(timeoutMs)]),
        async () => {
          cancellation.signal.throwIfAborted();
          await this.authorization.workspace(
            workspaceId,
            userId,
            IAM_ACTION.AssistantUse,
          );
        },
        async text => {
          if (text && Date.now() - lastDraftAt < 120) return;
          lastDraftAt = Date.now();
          const updated = await this.messages.updateAll(
            {content: text},
            {id: reply.id, status: 'pending'},
          );
          if (!updated.count) cancellation.abort();
        },
        AbortSignal.timeout(Math.floor(timeoutMs / 2)),
      );
      const completion = await this.conversations.beginTransaction(
        IsolationLevel.READ_COMMITTED,
      );
      try {
        await this.conversations.execute(
          'SELECT id FROM auth.workspace WHERE id=$1 FOR UPDATE',
          [workspaceId],
          {transaction: completion},
        );
        await this.authorization.workspace(
          workspaceId,
          userId,
          IAM_ACTION.AssistantUse,
          completion,
        );
        await this.conversations.execute(
          'SELECT id FROM assistant.conversation WHERE id=$1 FOR UPDATE',
          [id],
          {transaction: completion},
        );
        const current = await this.conversations.findById(id, undefined, {
          transaction: completion,
        });
        if (
          current.leaseToken !== token ||
          new Date(current.leaseExpiresAt!).getTime() <= Date.now()
        )
          throw new Error('The Assistant response expired');
        await this.messages.updateById(
          reply.id,
          {
            status: 'completed',
            content: result.answer,
            certainty: result.certainty,
            uncertainties: result.uncertainties,
            sources: result.sources,
            toolCalls: result.toolCalls,
            metrics: result.metrics,
            model: result.model,
            promptVersion: result.promptVersion,
            completedAt: new Date(),
          },
          {transaction: completion},
        );
        await this.conversations.updateById(
          id,
          {leaseToken: null, leaseExpiresAt: null, updatedAt: new Date()},
          {transaction: completion},
        );
        await completion.commit();
      } catch (error) {
        await completion.rollback();
        throw error;
      }
    } catch (error) {
      await this.messages.updateAll(
        {
          status: 'failed',
          content: `Could not complete the answer: ${(error as Error).message.slice(0, 600)}`,
          completedAt: new Date(),
        },
        {id: reply.id, status: 'pending'},
      );
      await this.conversations.updateAll(
        {leaseToken: null, leaseExpiresAt: null, updatedAt: new Date()},
        {id, leaseToken: token},
      );
      await this.authorization.workspace(
        workspaceId,
        userId,
        IAM_ACTION.AssistantUse,
      );
    } finally {
      clearInterval(monitor);
      if (this.active.get(id) === cancellation) this.active.delete(id);
    }

    return this.messages.findById(reply.id);
  }

  async stop(workspaceId: string, userId: string, id: string) {
    await this.manage(workspaceId, userId, id, 'stop');
    this.active.get(id)?.abort();
  }

  async rename(workspaceId: string, userId: string, id: string, body: unknown) {
    const parsed = createSchema.safeParse(body);
    if (!parsed.success || !parsed.data.title)
      throw new HttpErrors.UnprocessableEntity(
        'Provide a conversation title of 1–160 characters',
      );
    await this.manage(workspaceId, userId, id, 'rename', parsed.data.title);
  }

  async remove(workspaceId: string, userId: string, id: string) {
    await this.manage(workspaceId, userId, id, 'delete');
    this.active.get(id)?.abort();
  }

  private async manage(
    workspaceId: string,
    userId: string,
    id: string,
    action: 'stop' | 'rename' | 'delete',
    title?: string,
  ) {
    await this.requireConversation(workspaceId, userId, id);
    const transaction = await this.conversations.beginTransaction(
      IsolationLevel.READ_COMMITTED,
    );
    const options = {transaction};
    try {
      await this.conversations.execute(
        'SELECT id FROM auth.workspace WHERE id=$1 FOR UPDATE',
        [workspaceId],
        options,
      );
      await this.authorization.workspace(
        workspaceId,
        userId,
        IAM_ACTION.AssistantUse,
        transaction,
      );
      await this.conversations.execute(
        'SELECT id FROM assistant.conversation WHERE id=$1 FOR UPDATE',
        [id],
        options,
      );
      const conversation = await this.conversations.findOne(
        {
          where: {
            id,
            workspaceId,
            userId,
            deletedAt: {eq: null as unknown as Date},
          },
        },
        options,
      );
      if (!conversation)
        throw new HttpErrors.NotFound('Conversation not found');
      if (action !== 'rename')
        await this.messages.updateAll(
          {status: 'cancelled', completedAt: new Date()},
          {conversationId: id, role: 'assistant', status: 'pending'},
          options,
        );
      await this.conversations.updateById(
        id,
        {
          updatedAt: new Date(),
          ...(action === 'rename'
            ? {title}
            : {leaseToken: null, leaseExpiresAt: null}),
          ...(action === 'delete' ? {deletedAt: new Date()} : {}),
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
