import {BindingScope, inject, lifeCycleObserver, service} from '@loopback/core';
import {repository} from '@loopback/repository';
import {randomUUID} from 'node:crypto';
import {IssueCandidateRepository, TaskRepository} from '../repositories';
import {GithubAppService} from './github-app.service';
import {GithubConnectionService} from './github-connection.service';
import {IamAuthorizationService} from './iam-authorization.service';
import {IAM_ACTION} from '../authorization';
import {
  WORKER_SERVICE_OPTIONS_BINDING_KEY,
  WorkerServiceOptions,
} from './worker.service';

export const ISSUE_PUBLICATION_SERVICE_BINDING_KEY =
  'services.IssuePublicationService';

@lifeCycleObserver('issue-publication', {scope: BindingScope.SINGLETON})
export class IssuePublicationService {
  private timer?: ReturnType<typeof setInterval>;
  private pending?: Promise<void>;
  private stopping = false;
  constructor(
    @repository(IssueCandidateRepository)
    private candidates: IssueCandidateRepository,
    @repository(TaskRepository) private tasks: TaskRepository,
    @service(GithubAppService) private github: GithubAppService,
    @service(GithubConnectionService)
    private connections: GithubConnectionService,
    @service(IamAuthorizationService)
    private authorization: IamAuthorizationService,
    @inject(WORKER_SERVICE_OPTIONS_BINDING_KEY, {optional: true})
    private options: WorkerServiceOptions = {},
  ) {}

  start() {
    if (
      this.options.enabled === false ||
      process.env.GENERAL_TESTING_ENABLED === 'false' ||
      process.env.NODE_ENV === 'test'
    )
      return;
    const tick = () => {
      this.pending ??= this.tick()
        .catch(error =>
          console.error(
            'Issue publication recovery failed',
            (error as Error).message,
          ),
        )
        .finally(() => {
          this.pending = undefined;
        });
    };
    this.timer = setInterval(tick, 5000);
    this.timer.unref();
    tick();
  }
  async stop() {
    this.stopping = true;
    clearInterval(this.timer);
    await this.pending;
  }

  async tick() {
    const rows = (await this.candidates
      .execute(`SELECT id FROM execution.issue_candidate WHERE decision='approved' AND verification_status='confirmed' AND publication_attempts < 5
      AND ((publication_status IN ('pending','failed') AND publication_next_attempt_at <= now()) OR (publication_status='sending' AND publication_expires_at <= now())) ORDER BY created_at LIMIT 20`)) as {
      id: string;
    }[];
    for (const row of rows) {
      if (this.stopping) break;
      await this.publish(row.id);
    }
  }

  private async publish(id: string) {
    const token = randomUUID();
    const rows = (await this.candidates.execute(
      `WITH claimed AS (UPDATE execution.issue_candidate SET publication_status='sending', publication_token=$2, publication_expires_at=now()+interval '5 minutes', publication_attempts=publication_attempts+1
      WHERE id=$1 AND decision='approved' AND verification_status='confirmed' AND publication_attempts < 5 AND ((publication_status IN ('pending','failed') AND publication_next_attempt_at <= now()) OR (publication_status='sending' AND publication_expires_at <= now())) RETURNING id) SELECT id FROM claimed`,
      [id, token],
    )) as {id: string}[];
    if (!rows.length) return;
    const candidate = await this.candidates.findById(id);
    let attemptedPost = false;
    try {
      const task = await this.tasks.findById(candidate.taskId);
      if (
        task.kind !== 'general_testing' ||
        !task.endedAt ||
        task.status === 'cancelled' ||
        !candidate.decidedBy
      )
        throw new Error('The candidate is not eligible for publication');
      await this.authorization.workspace(
        task.workspaceId,
        candidate.decidedBy,
        IAM_ACTION.CandidateReview,
      );
      const target = await this.connections.targetForTask(
        task.id,
        task.workspaceId,
        task.environmentId,
      );
      const installationId = Number(target.installation.githubId);
      const repositoryId = Number(target.repository.githubId);
      const marker = `<!-- relay-candidate:${candidate.id} -->`;
      let issue = await this.github.findCandidateIssue(
        installationId,
        repositoryId,
        marker,
      );
      if (!issue) {
        if (candidate.publicationUncertain)
          throw new Error(
            'A previous GitHub create request had an uncertain outcome. No duplicate POST was sent; the issue could not yet be reconciled.',
          );
        const details = candidate.details;
        const body = [
          marker,
          candidate.description,
          '### Reproduction steps',
          ...details.steps.map((step, index) => `${index + 1}. ${step.action}`),
          '### Required starting conditions',
          ...details.preconditions.map(value => `- ${value}`),
          '### Expected behavior',
          details.expectedBehavior,
          '### Observed behavior',
          details.actualBehavior,
          `Target: ${task.targetUrl}`,
          `Source run: ${candidate.sourceRunId}`,
          `Independent verification run: ${candidate.verificationRunId}`,
          `This issue was independently replayed and approved by a workspace administrator.`,
        ].join('\n\n');
        // Persist the uncertainty before sending: a process crash must not cause a second POST.
        const owned = await this.candidates.updateAll(
          {publicationUncertain: true},
          {id, publicationToken: token},
        );
        if (!owned.count || this.stopping) return;
        attemptedPost = true;
        issue = await this.github.createIssue(
          installationId,
          repositoryId,
          candidate.title,
          body,
        );
      }
      await this.candidates.updateAll(
        {
          publicationStatus: 'published',
          githubUrl: issue.url,
          githubNumber: issue.number,
          publicationError: null,
          publicationToken: null,
          publicationExpiresAt: null,
          publicationNextAttemptAt: null,
          publicationUncertain: false,
          updatedAt: new Date(),
        },
        {id, publicationToken: token},
      );
    } catch (error) {
      const status = (error as {statusCode?: number}).statusCode;
      const permanent =
        status !== undefined && [400, 401, 403, 404, 409, 422].includes(status);
      const seconds = Math.max(
        30 * 2 ** Math.min(candidate.publicationAttempts ?? 1, 5),
        (error as {retryAfterSeconds?: number}).retryAfterSeconds ?? 0,
      );
      await this.candidates.updateAll(
        {
          publicationStatus: 'failed',
          publicationError: (error as Error).message.slice(0, 2000),
          publicationAttempts: permanent ? 5 : candidate.publicationAttempts,
          publicationUncertain:
            candidate.publicationUncertain || (attemptedPost && !permanent),
          publicationNextAttemptAt: permanent
            ? null
            : new Date(Date.now() + seconds * 1000),
          publicationToken: null,
          publicationExpiresAt: null,
        },
        {id, publicationToken: token},
      );
    }
  }
}
