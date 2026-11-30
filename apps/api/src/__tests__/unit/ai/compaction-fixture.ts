/* eslint-disable @typescript-eslint/naming-convention -- Chat Completions protocol fields. */
import {ChatMessage} from '../../../ai/types';

export function compactionReply(): ChatMessage {
  return {
    role: 'assistant',
    content: null,
    tool_calls: [
      {
        id: 'summary',
        type: 'function',
        function: {
          name: 'summarizeContext',
          arguments: JSON.stringify({
            summary:
              'Observed foo; clicked #foo-0 and #foo-4. Earlier rejected proposals require correction.',
            observations: ['The form displayed the exact error bar.'],
            completedActions: ['Clicked the form.'],
            openQuestions: [
              'Correct the JSON structure; re-read captured GitHub source excerpts when needed.',
            ],
          }),
        },
      },
    ],
    usage: {inputTokens: 100, outputTokens: 20, totalTokens: 120},
  };
}
