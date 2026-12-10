import type {GeneralPlan} from './general-testing';
import {KnowledgeVerificationSummary} from './knowledge-tools';
import {PrContextData} from './pr-context';
/* eslint-disable @typescript-eslint/naming-convention -- Chat Completions protocol uses snake_case fields. */
export const AGENT_VERDICT = {
  Passed: 'passed',
  Failed: 'failed',
  Inconclusive: 'inconclusive',
} as const;

export type AgentVerdict = (typeof AGENT_VERDICT)[keyof typeof AGENT_VERDICT];

export const AGENT_STOP_REASON = {
  Finished: 'finished',
  TurnLimit: 'turn_limit',
  ToolLimit: 'tool_limit',
  ContextLimit: 'context_limit',
  TokenLimit: 'token_limit',
  Cancelled: 'cancelled',
  Timeout: 'timeout',
  ProviderError: 'provider_error',
  BrowserError: 'browser_error',
} as const;

export type AgentStopReason =
  (typeof AGENT_STOP_REASON)[keyof typeof AGENT_STOP_REASON];

export interface AgentInput {
  prompt: string;
  targetUrl: string;
  generalPlanning?: {maxAreas: number; maxPages: number};
  generalTesting?: {
    path: string;
    title: string;
    features?: {path: string; label: string}[];
  };
  budget?: {
    maxTurns: number;
    maxToolCalls: number;
    timeoutMs: number;
    maxTokens: number;
  };
  reproduction?: ReproductionInput;
  verification?: VerificationInput;
  fixVerification?: FixVerificationInput;
}

export const REPRODUCTION_VERDICT = {
  Reproduced: 'reproduced',
  NotReproduced: 'not_reproduced',
  Inconclusive: 'inconclusive',
} as const;

export type ReproductionVerdict =
  (typeof REPRODUCTION_VERDICT)[keyof typeof REPRODUCTION_VERDICT];

export const FIX_VERDICT = {
  Fixed: 'fixed',
  NotFixed: 'not_fixed',
  Inconclusive: 'inconclusive',
} as const;
export type FixVerdict = (typeof FIX_VERDICT)[keyof typeof FIX_VERDICT];
export interface FixVerificationInput extends PrContextData {
  title: string;
  contextId: string;
  headSha: string;
}

export interface ReproductionInput {
  issue: {id: string; number: number; url: string; title: string; body: string};
  environment: {id: string; name: string; baseUrl: string};
  expectedBehavior: string | null;
  reportedBehavior: string | null;
}

export interface ReproductionStep {
  number: number;
  sourceStepNumber?: number;
  action: string;
  expectedBehavior: string;
  actualBehavior: string;
  sourceEventIds: string[];
}

export interface VerificationInput {
  kind: 'step_verification' | 'critic';
  sourceRunId: string;
  claim: ReproductionVerdict;
  preconditions: string[];
  steps: ReproductionStep[];
  expectedBehavior: string;
  actualBehavior: string;
  confirmedRunId?: string;
  minimizationTrial?: number;
}

export interface ReproductionDetails {
  preconditions: string[];
  steps: ReproductionStep[];
  expectedBehavior: string;
  actualBehavior: string;
  sourceEventIds: string[];
}

export interface AgentConclusion {
  verdict: AgentVerdict | ReproductionVerdict | FixVerdict;
  summary: string;
  confidence: number;
  steps: string[];
  observations: string[];
  reproduction?: ReproductionDetails;
}

export interface AgentResult extends AgentConclusion {
  generalPlan?: GeneralPlan;
  stopReason: AgentStopReason;
  turns: number;
  toolCalls: number;
  knowledgeVerifications?: KnowledgeVerificationSummary[];
  failedToolCalls?: number;
  tokenUsage?: TokenUsage;
  model: string;
  promptVersion: string;
}

export interface ToolCall {
  id: string;
  type: 'function';
  function: {name: string; arguments: string};
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  reportedRequests: number;
  unreportedRequests: number;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  images?: {url: string; detail: 'high' | 'low'}[];
  tool_calls?: ToolCall[];
  tool_call_id?: string;
  finishReason?: 'length';
  usage?: {inputTokens: number; outputTokens: number; totalTokens: number};
}

export interface AgentTool {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface AiProvider {
  readonly model: string;
  complete(
    messages: ChatMessage[],
    tools: AgentTool[],
    signal: AbortSignal,
    requiredTool?: string,
    maxOutputTokens?: number,
    onDelta?: (message: ChatMessage) => Promise<void>,
  ): Promise<ChatMessage>;
}

export type AgentEvent = (
  type: string,
  payload: Record<string, unknown>,
) => void;

export const AGENT_ACTIVITY_KIND = {
  Message: 'message',
  Observation: 'observation',
} as const;

export type AgentActivityKind =
  (typeof AGENT_ACTIVITY_KIND)[keyof typeof AGENT_ACTIVITY_KIND];
