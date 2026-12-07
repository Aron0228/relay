import { Run } from '../execution/execution.models';

export interface TestSchedule {
  id: string;
  environmentId: string;
  name: string;
  cron: string;
  timezone: string;
  instructions: string;
  enabled: boolean;
  nextRunAt: string;
  lastError?: string;
}

export interface GeneralTask {
  id: string;
  issueTitle: string;
  status: string;
  outcome?: string;
  createdAt: string;
  endedAt?: string;
  generalState?: { phase: string; summary?: string };
  result?: { summary: string };
}

export interface IssueCandidate {
  id: string;
  title: string;
  description: string;
  verificationStatus: string;
  decision: string;
  publicationStatus: string;
  publicationError?: string;
  githubUrl?: string;
  sourceRunId: string;
  verificationRunId?: string;
  details: {
    preconditions: string[];
    steps: { action: string }[];
    expectedBehavior: string;
    actualBehavior: string;
  };
}

export interface GeneralTestDetail {
  task: GeneralTask;
  runs: Run[];
  candidates: IssueCandidate[];
  metrics: {
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    failedToolCalls: number;
    unreportedRequests: number;
    reportedRequests: number;
    elapsedSeconds: number;
    toolCalls: number;
  };
}
