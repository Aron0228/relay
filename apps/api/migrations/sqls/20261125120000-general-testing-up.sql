CREATE TABLE execution.test_schedule (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES auth.workspace(id),
  environment_id uuid NOT NULL,
  created_by uuid NOT NULL REFERENCES auth."user"(id),
  name varchar(100) NOT NULL CHECK (length(trim(name)) > 0),
  cron text NOT NULL,
  timezone text NOT NULL,
  instructions text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  next_run_at timestamptz NOT NULL,
  last_run_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  FOREIGN KEY (environment_id, workspace_id) REFERENCES auth.environment(id, workspace_id)
);
CREATE INDEX test_schedule_due ON execution.test_schedule(next_run_at) WHERE enabled AND deleted_at IS NULL;

ALTER TABLE execution.task
  DROP CONSTRAINT task_kind_check,
  DROP CONSTRAINT task_source_check,
  DROP CONSTRAINT task_outcome_check,
  ALTER COLUMN source_comment_id DROP NOT NULL,
  ALTER COLUMN source_comment_url DROP NOT NULL,
  ADD COLUMN schedule_id uuid REFERENCES execution.test_schedule(id),
  ADD COLUMN scheduled_for timestamptz,
  ADD COLUMN general_state jsonb CHECK (jsonb_typeof(general_state) = 'object'),
  ADD COLUMN workflow_token uuid,
  ADD COLUMN workflow_expires_at timestamptz,
  ADD CONSTRAINT task_workflow_pair CHECK ((workflow_token IS NULL) = (workflow_expires_at IS NULL)),
  ADD CONSTRAINT task_kind_check CHECK (kind IN ('issue_reproduction','pr_verification','general_testing')),
  ADD CONSTRAINT task_source_check CHECK (
    (kind = 'issue_reproduction' AND issue_id IS NOT NULL AND pull_request_id IS NULL AND source_comment_id IS NOT NULL AND source_comment_url IS NOT NULL AND schedule_id IS NULL) OR
    (kind = 'pr_verification' AND issue_id IS NULL AND pull_request_id IS NOT NULL AND target_url IS NOT NULL AND base_sha IS NOT NULL AND head_sha IS NOT NULL AND source_comment_id IS NOT NULL AND source_comment_url IS NOT NULL AND schedule_id IS NULL) OR
    (kind = 'general_testing' AND issue_id IS NULL AND pull_request_id IS NULL AND source_comment_id IS NULL AND schedule_id IS NOT NULL AND scheduled_for IS NOT NULL AND target_url IS NOT NULL)
  ),
  ADD CONSTRAINT task_outcome_check CHECK (outcome IS NULL OR
    (kind='issue_reproduction' AND outcome IN ('reproduced','not_reproduced','inconclusive')) OR
    (kind='pr_verification' AND outcome IN ('fixed','not_fixed','inconclusive')) OR
    (kind='general_testing' AND outcome IN ('passed','failed','inconclusive'))),
  ADD CONSTRAINT task_schedule_occurrence UNIQUE(schedule_id, scheduled_for);
CREATE UNIQUE INDEX task_active_schedule ON execution.task(schedule_id) WHERE kind='general_testing' AND ended_at IS NULL;
CREATE INDEX general_task_workspace ON execution.task(workspace_id,created_at DESC,id) WHERE kind='general_testing';

ALTER TABLE execution.run DROP CONSTRAINT run_stage_check;
ALTER TABLE execution.run ADD CONSTRAINT run_stage_check CHECK (stage IN ('reproduction','step_verification','critic','fix_verification','general_planning','general_discovery','candidate_verification'));
ALTER TABLE execution.run_result DROP CONSTRAINT run_result_status_check;
ALTER TABLE execution.run_result ADD CONSTRAINT run_result_status_check CHECK (
  (type IN ('browser-test','general-planning') AND status IN ('passed','failed','inconclusive')) OR
  (type IN ('issue-reproduction','step-verification','issue-critic','general-discovery','candidate-verification') AND status IN ('reproduced','not_reproduced','inconclusive')) OR
  (type='fix-verification' AND status IN ('fixed','not_fixed','inconclusive')));

CREATE TABLE execution.issue_candidate (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  environment_id uuid NOT NULL,
  source_run_id uuid NOT NULL,
  verification_run_id uuid,
  fingerprint varchar(64) NOT NULL,
  title varchar(200) NOT NULL,
  description text NOT NULL,
  details jsonb NOT NULL CHECK (jsonb_typeof(details)='object'),
  verification_status text NOT NULL DEFAULT 'pending' CHECK (verification_status IN ('pending','confirmed','not_reproduced','inconclusive')),
  verification_result jsonb,
  decision text NOT NULL DEFAULT 'pending' CHECK (decision IN ('pending','approved','rejected')),
  decided_by uuid REFERENCES auth."user"(id),
  decided_at timestamptz,
  publication_status text NOT NULL DEFAULT 'pending' CHECK (publication_status IN ('pending','sending','published','failed')),
  publication_token uuid,
  publication_expires_at timestamptz,
  publication_attempts integer NOT NULL DEFAULT 0 CHECK (publication_attempts >= 0),
  publication_next_attempt_at timestamptz,
  publication_uncertain boolean NOT NULL DEFAULT false,
  publication_error text,
  github_url text,
  github_number integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(task_id,fingerprint),
  FOREIGN KEY(task_id,workspace_id,environment_id) REFERENCES execution.task(id,workspace_id,environment_id),
  FOREIGN KEY(source_run_id,task_id) REFERENCES execution.run(id,task_id),
  FOREIGN KEY(verification_run_id,task_id) REFERENCES execution.run(id,task_id),
  CHECK (decision <> 'approved' OR verification_status='confirmed'),
  CHECK ((publication_token IS NULL) = (publication_expires_at IS NULL))
);
CREATE INDEX candidate_publication_due ON execution.issue_candidate(publication_next_attempt_at) WHERE decision='approved' AND publication_status <> 'published';
