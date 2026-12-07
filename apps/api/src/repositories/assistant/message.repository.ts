import {inject} from '@loopback/core';
import {DefaultTransactionalRepository} from '@loopback/repository';
import {AssistantMessage} from '../../models/assistant/message.model';
import {
  POSTGRES_DATASOURCE_BINDING_KEY,
  PostgresDataSource,
} from '../../datasources';

export const ASSISTANT_MESSAGE_REPOSITORY_BINDING_KEY =
  'repositories.AssistantMessageRepository';

export class AssistantMessageRepository extends DefaultTransactionalRepository<
  AssistantMessage,
  string
> {
  constructor(
    @inject(POSTGRES_DATASOURCE_BINDING_KEY) dataSource: PostgresDataSource,
  ) {
    super(AssistantMessage, dataSource);
  }
}
