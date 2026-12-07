import {TokenUsage} from './types';

export const ASSISTANT_CERTAINTY = {
  Supported: 'supported',
  Tentative: 'tentative',
  Insufficient: 'insufficient',
} as const;
export type AssistantCertainty =
  (typeof ASSISTANT_CERTAINTY)[keyof typeof ASSISTANT_CERTAINTY];
export const ASSISTANT_SOURCE_KIND = {
  Run: 'run',
  Event: 'event',
  Knowledge: 'knowledge',
  Metrics: 'metrics',
  Environment: 'environment',
  Guide: 'guide',
} as const;
export type AssistantSourceKind =
  (typeof ASSISTANT_SOURCE_KIND)[keyof typeof ASSISTANT_SOURCE_KIND];
export interface AssistantSource {
  id: string;
  kind: AssistantSourceKind;
  title: string;
  href?: string;
  data: Record<string, unknown>;
}
export interface AssistantToolTrace {
  name: string;
  status: 'running' | 'completed' | 'failed';
  sourceIds: string[];
  error?: string;
}
export interface AssistantMetrics {
  tokenUsage?: TokenUsage;
  turns?: number;
  toolCalls?: number;
  failedToolCalls?: number;
  compactions?: number;
}
export interface AssistantToolOutput {
  data: unknown;
  sources: AssistantSource[];
}
