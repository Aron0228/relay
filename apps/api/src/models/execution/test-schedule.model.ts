import {Entity, model, property} from '@loopback/repository';

@model({settings: {postgresql: {schema: 'execution', table: 'test_schedule'}}})
export class TestSchedule extends Entity {
  @property({
    type: 'string',
    id: true,
    generated: true,
    postgresql: {columnName: 'id'},
  })
  id!: string;

  @property({
    type: 'string',
    required: true,
    postgresql: {columnName: 'workspace_id'},
  })
  workspaceId!: string;

  @property({
    type: 'string',
    required: true,
    postgresql: {columnName: 'environment_id'},
  })
  environmentId!: string;

  @property({
    type: 'string',
    required: true,
    postgresql: {columnName: 'created_by'},
  })
  createdBy!: string;

  @property({type: 'string', required: true, postgresql: {columnName: 'name'}})
  name!: string;

  @property({type: 'string', required: true, postgresql: {columnName: 'cron'}})
  cron!: string;

  @property({
    type: 'string',
    required: true,
    postgresql: {columnName: 'timezone'},
  })
  timezone!: string;

  @property({
    type: 'string',
    required: true,
    postgresql: {columnName: 'instructions'},
  })
  instructions!: string;

  @property({
    type: 'boolean',
    required: true,
    postgresql: {columnName: 'enabled'},
  })
  enabled!: boolean;

  @property({
    type: 'date',
    required: true,
    postgresql: {columnName: 'next_run_at'},
  })
  nextRunAt!: Date;

  @property({type: 'date', postgresql: {columnName: 'last_run_at'}})
  lastRunAt?: Date | null;

  @property({type: 'string', postgresql: {columnName: 'last_error'}})
  lastError?: string | null;

  @property({type: 'date', postgresql: {columnName: 'created_at'}})
  createdAt?: Date | null;

  @property({type: 'date', postgresql: {columnName: 'updated_at'}})
  updatedAt?: Date | null;

  @property({type: 'date', postgresql: {columnName: 'deleted_at'}})
  deletedAt?: Date | null;

  constructor(data?: Partial<TestSchedule>) {
    super(data);
  }
}
