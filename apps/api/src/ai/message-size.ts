import {AgentTool, ChatMessage} from './types';

export function contextCharacters(messages: ChatMessage[]): number {
  return JSON.stringify(messages, (key, value) =>
    key === 'images' ? '[attached images]' : value,
  ).length;
}

export function requestInputEstimate(
  messages: ChatMessage[],
  tools: AgentTool[],
): number {
  const text = JSON.stringify({messages, tools}, (key, value) =>
    key === 'images' ? '[attached images]' : value,
  );
  // A bounded high-detail 1280x720 image reserves 4096 tokens when usage is unknown.
  return (
    Buffer.byteLength(text) +
    messages.reduce(
      (sum, message) => sum + (message.images?.length ?? 0) * 4096,
      0,
    )
  );
}
