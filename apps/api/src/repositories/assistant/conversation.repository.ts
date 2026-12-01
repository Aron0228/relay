import {inject} from '@loopback/core';
import {DefaultTransactionalRepository} from '@loopback/repository';
import {AssistantConversation} from '../../models/assistant/conversation.model';
import {
  POSTGRES_DATASOURCE_BINDING_KEY,
  PostgresDataSource,
} from '../../datasources';

export const ASSISTANT_CONVERSATION_REPOSITORY_BINDING_KEY =
  'repositories.AssistantConversationRepository';

export class AssistantConversationRepository extends DefaultTransactionalRepository<
  AssistantConversation,
  string
> {
  constructor(
    @inject(POSTGRES_DATASOURCE_BINDING_KEY) dataSource: PostgresDataSource,
  ) {
    super(AssistantConversation, dataSource);
  }
}
