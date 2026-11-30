import {inject} from '@loopback/core';
import {DefaultTransactionalRepository} from '@loopback/repository';
import {TestSchedule} from '../../models';
import {
  POSTGRES_DATASOURCE_BINDING_KEY,
  PostgresDataSource,
} from '../../datasources';

export const TEST_SCHEDULE_REPOSITORY_BINDING_KEY =
  'repositories.TestScheduleRepository';

export class TestScheduleRepository extends DefaultTransactionalRepository<
  TestSchedule,
  string
> {
  constructor(
    @inject(POSTGRES_DATASOURCE_BINDING_KEY) dataSource: PostgresDataSource,
  ) {
    super(TestSchedule, dataSource);
  }
}
