export interface AssistantSource {
  id: string;
  kind: 'run' | 'event' | 'knowledge' | 'metrics' | 'environment' | 'guide';
  title: string;
  href?: string;
  data: Record<string, unknown>;
}

export interface Conversation {
  id: string;
  title: string;
  updatedAt?: string;
}

export interface AssistantMessage {
  id: string;
  requestId?: string;
  role: 'user' | 'assistant';
  status: 'pending' | 'completed' | 'failed' | 'cancelled';
  content: string;
  certainty?: 'supported' | 'tentative' | 'insufficient';
  uncertainties: string[];
  sources: AssistantSource[];
  toolCalls: { name: string; status: string; error?: string }[];
  metrics?: {
    tokenUsage?: { totalTokens: number; reportedRequests: number; unreportedRequests: number };
  };
}

export interface ConversationDetail {
  conversation: Conversation;
  messages: AssistantMessage[];
  historyLimit: number;
}

export interface MetricGroup {
  stage?: string;
  status: string;
  runs: number;
  inputTokens: number;
  outputTokens: number;
  failedToolCalls: number;
  averageDurationSeconds: number | null;
}
