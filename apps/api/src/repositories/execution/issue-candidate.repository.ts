import {inject} from '@loopback/core';
import {DefaultTransactionalRepository} from '@loopback/repository';
import {IssueCandidate} from '../../models';
import {
  POSTGRES_DATASOURCE_BINDING_KEY,
  PostgresDataSource,
} from '../../datasources';

export const ISSUE_CANDIDATE_REPOSITORY_BINDING_KEY =
  'repositories.IssueCandidateRepository';

export class IssueCandidateRepository extends DefaultTransactionalRepository<
  IssueCandidate,
  string
> {
  constructor(
    @inject(POSTGRES_DATASOURCE_BINDING_KEY) dataSource: PostgresDataSource,
  ) {
    super(IssueCandidate, dataSource);
  }
}
