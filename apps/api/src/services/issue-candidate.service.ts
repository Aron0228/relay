import {BindingScope, injectable, service} from '@loopback/core';
import {repository, Transaction, IsolationLevel} from '@loopback/repository';
import {HttpErrors} from '@loopback/rest';
import {createHash} from 'node:crypto';
import {z} from 'zod';
import {AgentResult} from '../ai/types';
import {coversKnowledgePath} from '../ai/knowledge-scope';
import {verificationStepError} from '../ai/verification-steps';
import {IssueCandidate, Run, Task} from '../models';
import {
  IssueCandidateRepository,
  RunEventRepository,
  TaskRepository,
} from '../repositories';
import {IAM_ACTION} from '../authorization';
import {IamAuthorizationService} from './iam-authorization.service';

export const ISSUE_CANDIDATE_SERVICE_BINDING_KEY =
  'services.IssueCandidateService';
export const candidateDecisionSchema = z
  .object({
    accept: z.boolean(),
    title: z.string().trim().min(1).max(200).optional(),
    description: z.string().trim().min(1).max(12000).optional(),
  })
  .strict();

@injectable({scope: BindingScope.SINGLETON})
export class IssueCandidateService {
  constructor(
    @repository(IssueCandidateRepository)
    private candidates: IssueCandidateRepository,
    @repository(RunEventRepository) private events: RunEventRepository,
    @repository(TaskRepository) private tasks: TaskRepository,
    @service(IamAuthorizationService)
    private authorization: IamAuthorizationService,
  ) {}

  async validEvidence(
    run: Run,
    result: AgentResult,
    transaction: Transaction,
  ): Promise<boolean> {
    const details = result.reproduction;
    if (
      run.status !== 'completed' ||
      result.stopReason !== 'finished' ||
      !details?.steps.length ||
      !details.sourceEventIds.length ||
      details.steps.some(step => !step.sourceEventIds.length)
    )
      return false;
    const ids = [
      ...new Set([
        ...details.sourceEventIds,
        ...details.steps.flatMap(step => step.sourceEventIds),
      ]),
    ];
    const evidence = await this.events.find(
      {where: {runId: run.id, type: 'agent.evidence', id: {inq: ids}}},
      {transaction},
    );
    if (evidence.length !== ids.length) return false;
    const urls = evidence.map(
      event =>
        /^URL: (https?:\/\/[^\s]+)/.exec(
          String(event.payload.observation),
        )?.[1],
    );
    if (urls.some(url => !url)) return false;
    const target = new URL(run.agentInput!.targetUrl);
    const observed = urls.map(url => new URL(url!));
    return (
      observed.every(url => url.origin === target.origin) &&
      observed.some(url =>
        coversKnowledgePath(
          run.agentInput?.generalTesting?.path ?? '/',
          url.pathname,
        ),
      )
    );
  }

  async capture(
    task: Task,
    run: Run,
    result: AgentResult,
    transaction: Transaction,
  ) {
    if (
      result.verdict !== 'reproduced' ||
      !(await this.validEvidence(run, result, transaction))
    )
      return;
    const details = result.reproduction!;
    const fingerprint = createHash('sha256')
      .update(
        JSON.stringify({
          path: run.agentInput?.generalTesting?.path,
          expected: details.expectedBehavior
            .toLowerCase()
            .replace(/\s+/g, ' ')
            .trim(),
          actual: details.actualBehavior
            .toLowerCase()
            .replace(/\s+/g, ' ')
            .trim(),
        }),
      )
      .digest('hex');
    const existing = await this.candidates.findOne(
      {where: {taskId: task.id, fingerprint}},
      {transaction},
    );
    if (existing) return existing;

    return this.candidates.create(
      {
        taskId: task.id,
        workspaceId: task.workspaceId,
        environmentId: task.environmentId,
        sourceRunId: run.id,
        fingerprint,
        title: result.summary.slice(0, 200),
        description: result.summary,
        details,
        verificationStatus: 'pending',
        decision: 'pending',
        publicationStatus: 'pending',
      },
      {transaction},
    );
  }

  async verify(
    candidate: IssueCandidate,
    run: Run,
    result: AgentResult,
    transaction: Transaction,
  ) {
    const valid =
      run.id !== candidate.sourceRunId &&
      (await this.validEvidence(run, result, transaction));
    const mappingError =
      run.agentInput?.verification &&
      verificationStepError(
        run.agentInput.verification,
        result.reproduction?.steps ?? [],
        true,
      );
    const status =
      valid && !mappingError && result.verdict === 'reproduced'
        ? 'confirmed'
        : valid && !mappingError && result.verdict === 'not_reproduced'
          ? 'not_reproduced'
          : 'inconclusive';

    await this.candidates.updateById(
      candidate.id,
      {
        verificationStatus: status,
        verificationResult: result,
        updatedAt: new Date(),
      },
      {transaction},
    );
  }

  async decide(
    workspaceId: string,
    taskId: string,
    candidateId: string,
    userId: string,
    body: unknown,
  ) {
    await this.authorization.workspace(
      workspaceId,
      userId,
      IAM_ACTION.CandidateReview,
    );
    const parsed = candidateDecisionSchema.safeParse(body);
    if (!parsed.success)
      throw new HttpErrors.UnprocessableEntity(
        'Provide accept and optional title or description',
      );
    const transaction = await this.candidates.beginTransaction(
      IsolationLevel.READ_COMMITTED,
    );
    const options = {transaction};

    try {
      await this.candidates.execute(
        'SELECT id FROM auth.workspace WHERE id=$1 FOR UPDATE',
        [workspaceId],
        options,
      );
      await this.authorization.workspace(
        workspaceId,
        userId,
        IAM_ACTION.CandidateReview,
        transaction,
      );
      await this.candidates.execute(
        'SELECT id FROM execution.issue_candidate WHERE id=$1 FOR UPDATE',
        [candidateId],
        options,
      );
      const candidate = await this.candidates.findOne(
        {where: {id: candidateId, taskId, workspaceId}},
        options,
      );
      if (!candidate) throw new HttpErrors.NotFound('Candidate not found');
      const task = await this.tasks.findById(taskId, undefined, options);
      if (task.kind !== 'general_testing')
        throw new HttpErrors.NotFound('General test not found');
      if (
        candidate.decision === 'approved' ||
        candidate.publicationStatus === 'sending' ||
        candidate.publicationStatus === 'published'
      )
        throw new HttpErrors.Conflict(
          'This candidate has already been approved for publication',
        );
      if (parsed.data.accept && candidate.verificationStatus !== 'confirmed')
        throw new HttpErrors.Conflict(
          'Only independently confirmed candidates can be published',
        );
      if (parsed.data.accept && (!task.endedAt || task.status === 'cancelled'))
        throw new HttpErrors.Conflict(
          'Wait for the general test to complete before publishing',
        );
      const {accept, ...content} = parsed.data;
      await this.candidates.updateById(
        candidateId,
        {
          ...content,
          decision: accept ? 'approved' : 'rejected',
          decidedBy: userId,
          decidedAt: new Date(),
          publicationStatus: 'pending',
          publicationNextAttemptAt: accept ? new Date() : null,
          updatedAt: new Date(),
        },
        options,
      );
      await transaction.commit();
      return await this.candidates.findById(candidateId);
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  }
}
