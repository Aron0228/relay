import { AssistantSource } from '../assistant/assistant.models';
export interface MetricTotals {
  runs: number;
  completed: number;
  failed: number;
  cancelled: number;
  conclusive: number;
  inconclusive: number;
  findings: number;
  withoutResult: number;
  inputTokens: number;
  outputTokens: number;
  unreportedRequests: number;
  runsWithoutUsage: number;
  failedToolCalls: number;
  durationSeconds: number;
  timedRuns: number;
}

export interface DashboardSnapshot {
  sourceId: string;
  environmentId?: string;
  since: string;
  until: string;
  generatedAt: string | null;
  stale: boolean;
  days: (MetricTotals & { day: string })[];
  totals: MetricTotals;
  previous: MetricTotals;
  note: string;
}

export interface DashboardInsight {
  id: string;
  environmentId: string;
  status: string;
  error?: string;
  createdAt: string;
  snapshot: DashboardSnapshot;
  answer?: {
    answer: string;
    certainty: string;
    uncertainties: string[];
    sources: AssistantSource[];
  };
  publishable: boolean;
  publicationStatus: string;
  publicationAttempts: number;
  publicationError?: string;
  githubUrl?: string;
  issueTitle?: string;
  issueBody?: string;
}
