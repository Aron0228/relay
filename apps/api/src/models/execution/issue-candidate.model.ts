import {Entity, model, property} from '@loopback/repository';
import {AgentResult, ReproductionDetails} from '../../ai/types';
export const CANDIDATE_VERIFICATION_STATUS = {
  Pending: 'pending',
  Confirmed: 'confirmed',
  NotReproduced: 'not_reproduced',
  Inconclusive: 'inconclusive',
} as const;
export type CandidateVerificationStatus =
  (typeof CANDIDATE_VERIFICATION_STATUS)[keyof typeof CANDIDATE_VERIFICATION_STATUS];
export const CANDIDATE_DECISION = {
  Pending: 'pending',
  Approved: 'approved',
  Rejected: 'rejected',
} as const;
export type CandidateDecision =
  (typeof CANDIDATE_DECISION)[keyof typeof CANDIDATE_DECISION];
export const PUBLICATION_STATUS = {
  Pending: 'pending',
  Sending: 'sending',
  Published: 'published',
  Failed: 'failed',
} as const;
export type PublicationStatus =
  (typeof PUBLICATION_STATUS)[keyof typeof PUBLICATION_STATUS];

@model({
  settings: {postgresql: {schema: 'execution', table: 'issue_candidate'}},
})
export class IssueCandidate extends Entity {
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
    postgresql: {columnName: 'task_id'},
  })
  taskId!: string;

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
    postgresql: {columnName: 'source_run_id'},
  })
  sourceRunId!: string;

  @property({type: 'string', postgresql: {columnName: 'verification_run_id'}})
  verificationRunId?: string | null;

  @property({
    type: 'string',
    required: true,
    postgresql: {columnName: 'fingerprint'},
  })
  fingerprint!: string;

  @property({type: 'string', required: true, postgresql: {columnName: 'title'}})
  title!: string;

  @property({
    type: 'string',
    required: true,
    postgresql: {columnName: 'description'},
  })
  description!: string;

  @property({
    type: 'object',
    required: true,
    postgresql: {columnName: 'details', dataType: 'jsonb'},
  })
  details!: ReproductionDetails;

  @property({type: 'string', postgresql: {columnName: 'verification_status'}})
  verificationStatus?: CandidateVerificationStatus | null;

  @property({
    type: 'object',
    postgresql: {columnName: 'verification_result', dataType: 'jsonb'},
  })
  verificationResult?: AgentResult | null;

  @property({type: 'string', postgresql: {columnName: 'decision'}})
  decision?: CandidateDecision | null;

  @property({type: 'string', postgresql: {columnName: 'decided_by'}})
  decidedBy?: string | null;

  @property({type: 'date', postgresql: {columnName: 'decided_at'}})
  decidedAt?: Date | null;

  @property({type: 'string', postgresql: {columnName: 'publication_status'}})
  publicationStatus?: PublicationStatus | null;

  @property({type: 'string', postgresql: {columnName: 'publication_token'}})
  publicationToken?: string | null;

  @property({type: 'date', postgresql: {columnName: 'publication_expires_at'}})
  publicationExpiresAt?: Date | null;

  @property({type: 'number', postgresql: {columnName: 'publication_attempts'}})
  publicationAttempts?: number | null;

  @property({
    type: 'date',
    postgresql: {columnName: 'publication_next_attempt_at'},
  })
  publicationNextAttemptAt?: Date | null;

  @property({
    type: 'boolean',
    postgresql: {columnName: 'publication_uncertain'},
  })
  publicationUncertain?: boolean | null;

  @property({type: 'string', postgresql: {columnName: 'publication_error'}})
  publicationError?: string | null;

  @property({type: 'string', postgresql: {columnName: 'github_url'}})
  githubUrl?: string | null;

  @property({type: 'number', postgresql: {columnName: 'github_number'}})
  githubNumber?: number | null;

  @property({type: 'date', postgresql: {columnName: 'created_at'}})
  createdAt?: Date | null;

  @property({type: 'date', postgresql: {columnName: 'updated_at'}})
  updatedAt?: Date | null;

  constructor(data?: Partial<IssueCandidate>) {
    super(data);
  }
}
