import {z} from 'zod';
import {RUN_STATUS} from '../models/execution/run.model';
import {AgentTool} from './types';
import {ASSISTANT_CERTAINTY} from './assistant-types';

export const ASSISTANT_TOOL = {
  Environments: 'listEnvironments',
  Runs: 'searchRuns',
  Run: 'getRun',
  Events: 'getRunEvents',
  Metrics: 'getRunMetrics',
  Dashboard: 'getDashboardMetrics',
  Knowledge: 'searchEnvironmentKnowledge',
  Guide: 'getSystemGuide',
  Finish: 'finish',
} as const;
const scope = {
  environmentId: z
    .uuid()
    .nullable()
    .optional()
    .describe(
      'Exact ID returned by listEnvironments. Omit or use null for all environments; never use a name or invent an ID.',
    ),
  days: z.number().int().min(1).max(90).default(7),
};
export const assistantFinishSchema = z
  .object({
    answer: z.string().trim().min(1).max(10000),
    certainty: z.enum(Object.values(ASSISTANT_CERTAINTY)),
    uncertainties: z.array(z.string().min(1).max(1000)).max(5),
    sourceIds: z.array(z.string().min(1).max(160)).max(20),
  })
  .strict();
export const ASSISTANT_TOOL_SCHEMAS: Readonly<Record<string, z.ZodType>> = {
  [ASSISTANT_TOOL.Environments]: z.object({}).strict(),
  [ASSISTANT_TOOL.Runs]: z
    .object({
      ...scope,
      query: z.string().max(200).default(''),
      status: z.enum(Object.values(RUN_STATUS)).optional(),
      limit: z.number().int().min(1).max(10).default(5),
    })
    .strict(),
  [ASSISTANT_TOOL.Run]: z.object({runId: z.uuid()}).strict(),
  [ASSISTANT_TOOL.Events]: z
    .object({
      runId: z.uuid(),
      beforeSequence: z.number().int().positive().optional(),
    })
    .strict(),
  [ASSISTANT_TOOL.Metrics]: z.object(scope).strict(),
  [ASSISTANT_TOOL.Dashboard]: z
    .object({
      environmentId: scope.environmentId,
      days: z
        .union([z.literal(1), z.literal(7), z.literal(30), z.literal(90)])
        .default(7),
    })
    .strict(),
  [ASSISTANT_TOOL.Knowledge]: z
    .object({
      environmentId: z
        .uuid()
        .describe(
          'Required exact environment UUID from listEnvironments. Discover it first; never substitute a name.',
        ),
      query: z.string().max(200).default(''),
    })
    .strict(),
  [ASSISTANT_TOOL.Guide]: z.object({}).strict(),
};
const descriptions: Record<string, string> = {
  [ASSISTANT_TOOL.Dashboard]:
    'Read stored daily UTC dashboard aggregates for the last 1, 7, 30 or 90 complete days and the preceding equal period. Today and planning runs are excluded. These are run-level indicators, not measured accuracy.',
  [ASSISTANT_TOOL.Environments]:
    'List up to 50 environments in the current workspace.',
  [ASSISTANT_TOOL.Runs]:
    'Search up to 10 recent runs, restricted to 1–90 days and optionally an environment or run status. The query matches the title or run ID. Use IDs from these results to read details.',
  [ASSISTANT_TOOL.Run]:
    'Read a workspace run and its saved result. Does not expose credentials, access tokens or provider configuration.',
  [ASSISTANT_TOOL.Events]:
    'Read up to 12 recent public observations/errors from a workspace run, with evidence IDs. Page backwards with beforeSequence.',
  [ASSISTANT_TOOL.Metrics]:
    'Compute run counts, reported tokens, failed tool calls and durations for 1–90 days. These are on-demand run-level aggregates, not measured accuracy or daily dashboard data.',
  [ASSISTANT_TOOL.Knowledge]:
    'Search up to 10 active environment knowledge records, including confidence, scope, version and verification information.',
  [ASSISTANT_TOOL.Guide]:
    'Read the approved explanation of the implemented testing workflows and measurement limitations.',
};
export const ASSISTANT_TOOLS: AgentTool[] = [
  ...Object.entries(ASSISTANT_TOOL_SCHEMAS).map(([name, schema]) => ({
    type: 'function' as const,
    function: {
      name,
      description: descriptions[name],
      parameters: z.toJSONSchema(schema),
    },
  })),
  {
    type: 'function',
    function: {
      name: ASSISTANT_TOOL.Finish,
      description:
        'Return a user-facing Markdown answer, its certainty, limitations and only source IDs returned by tools. Never invent citations.',
      parameters: z.toJSONSchema(assistantFinishSchema),
    },
  },
];
