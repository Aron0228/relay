export const RUN_STATUS = {
  Queued: 'queued',
  Running: 'running',
  Completed: 'completed',
  Failed: 'failed',
  Cancelled: 'cancelled',
} as const;

export type RunStatus = (typeof RUN_STATUS)[keyof typeof RUN_STATUS];

export interface Run {
  id: string;
  taskId?: string;
  stage?: string;
  attempt?: number;
  workspaceId?: string;
  environmentId?: string;
  title: string;
  targetUrl?: string;
  status: RunStatus;
  cancelRequested: boolean;
  workerPid?: number;
  videoFile?: string;
  error?: string;
  createdAt: string;
  queuedAt?: string;
  startedAt?: string;
  endedAt?: string;
}

export interface RunEvent {
  id: string;
  sequence: number;
  type: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface RunResult {
  result: {
    verdict:
      | 'passed'
      | 'failed'
      | 'inconclusive'
      | 'reproduced'
      | 'not_reproduced'
      | 'fixed'
      | 'not_fixed';
    summary: string;
    steps: string[];
    observations: string[];
  };
}

export interface WorkerAvailability {
  state: 'connected' | 'paused' | 'no-consumers' | 'unknown';
  slotLimit: number;
  occupiedSlots: number;
  admissionSlots: number;
  queuedRuns: number;
}

export interface RunPage {
  items: Run[];
  nextCursor: string | null;
}

export const isActive = (run: Run) => run.status === 'running' || run.status === 'queued';
