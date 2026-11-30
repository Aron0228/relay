import {Entity, model, property} from '@loopback/repository';
import {
  AssistantSource,
  AssistantToolTrace,
  AssistantMetrics,
} from '../../ai/assistant-types';
@model({settings: {postgresql: {schema: 'assistant', table: 'message'}}})
export class AssistantMessage extends Entity {
  @property({
    type: 'string',
    postgresql: {columnName: 'id', dataType: 'uuid'},
    id: true,
    generated: true,
  })
  id!: string;

  @property({
    type: 'string',
    postgresql: {columnName: 'conversation_id', dataType: 'uuid'},
  })
  conversationId!: string;

  @property({
    type: 'string',
    postgresql: {columnName: 'request_id', dataType: 'text'},
  })
  requestId!: string;

  @property({
    type: 'string',
    postgresql: {columnName: 'role', dataType: 'text'},
  })
  role!: string;

  @property({
    type: 'string',
    postgresql: {columnName: 'status', dataType: 'text'},
  })
  status!: string;

  @property({
    type: 'string',
    postgresql: {columnName: 'content', dataType: 'text'},
  })
  content!: string;

  @property({
    type: 'string',
    postgresql: {columnName: 'certainty', dataType: 'text'},
  })
  certainty?: string | null;

  @property({
    type: 'array',
    postgresql: {columnName: 'uncertainties', dataType: 'jsonb'},
    itemType: 'string',
  })
  uncertainties!: string[];

  @property({
    type: 'array',
    postgresql: {columnName: 'sources', dataType: 'jsonb'},
    itemType: 'object',
  })
  sources!: AssistantSource[];

  @property({
    type: 'array',
    postgresql: {columnName: 'tool_calls', dataType: 'jsonb'},
    itemType: 'object',
  })
  toolCalls!: AssistantToolTrace[];

  @property({
    type: 'object',
    postgresql: {columnName: 'metrics', dataType: 'jsonb'},
  })
  metrics!: AssistantMetrics;

  @property({
    type: 'string',
    postgresql: {columnName: 'model', dataType: 'text'},
  })
  model?: string | null;

  @property({
    type: 'string',
    postgresql: {columnName: 'prompt_version', dataType: 'text'},
  })
  promptVersion?: string | null;

  @property({
    type: 'date',
    postgresql: {columnName: 'created_at', dataType: 'timestamptz'},
  })
  createdAt!: Date;

  @property({
    type: 'date',
    postgresql: {columnName: 'completed_at', dataType: 'timestamptz'},
  })
  completedAt?: Date | null;

  constructor(data?: Partial<AssistantMessage>) {
    super(data);
  }
}
