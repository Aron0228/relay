import {Entity, model, property} from '@loopback/repository';

@model({settings: {postgresql: {schema: 'assistant', table: 'conversation'}}})
export class AssistantConversation extends Entity {
  @property({
    type: 'string',
    postgresql: {columnName: 'id', dataType: 'uuid'},
    id: true,
    generated: true,
  })
  id!: string;

  @property({
    type: 'string',
    postgresql: {columnName: 'workspace_id', dataType: 'uuid'},
  })
  workspaceId!: string;

  @property({
    type: 'string',
    postgresql: {columnName: 'user_id', dataType: 'uuid'},
  })
  userId!: string;

  @property({
    type: 'string',
    postgresql: {columnName: 'title', dataType: 'text'},
  })
  title!: string;

  @property({
    type: 'string',
    postgresql: {columnName: 'lease_token', dataType: 'uuid'},
  })
  leaseToken?: string | null;

  @property({
    type: 'date',
    postgresql: {columnName: 'lease_expires_at', dataType: 'timestamptz'},
  })
  leaseExpiresAt?: Date | null;

  @property({
    type: 'date',
    postgresql: {columnName: 'created_at', dataType: 'timestamptz'},
  })
  createdAt!: Date;

  @property({
    type: 'date',
    postgresql: {columnName: 'updated_at', dataType: 'timestamptz'},
  })
  updatedAt!: Date;

  @property({
    type: 'date',
    postgresql: {columnName: 'deleted_at', dataType: 'timestamptz'},
  })
  deletedAt?: Date | null;

  constructor(data?: Partial<AssistantConversation>) {
    super(data);
  }
}
