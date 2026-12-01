DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM execution.task WHERE kind='general_testing') THEN
    RAISE EXCEPTION 'General testing history must be removed explicitly before rolling back this migration';
  END IF;
END $$;
DROP TABLE execution.issue_candidate;
ALTER TABLE execution.task DROP CONSTRAINT task_source_check, DROP CONSTRAINT task_outcome_check, DROP CONSTRAINT task_kind_check, DROP CONSTRAINT task_workflow_pair, DROP CONSTRAINT task_schedule_occurrence;
DROP INDEX execution.task_active_schedule;
DROP INDEX execution.general_task_workspace;
ALTER TABLE execution.task DROP COLUMN workflow_token, DROP COLUMN workflow_expires_at, DROP COLUMN general_state, DROP COLUMN scheduled_for, DROP COLUMN schedule_id,
 ALTER COLUMN source_comment_id SET NOT NULL, ALTER COLUMN source_comment_url SET NOT NULL;
DROP TABLE execution.test_schedule;
ALTER TABLE execution.task ADD CONSTRAINT task_kind_check CHECK (kind IN ('issue_reproduction','pr_verification')),
 ADD CONSTRAINT task_source_check CHECK (
  (kind='issue_reproduction' AND issue_id IS NOT NULL AND pull_request_id IS NULL) OR
  (kind='pr_verification' AND issue_id IS NULL AND pull_request_id IS NOT NULL AND target_url IS NOT NULL AND base_sha IS NOT NULL AND head_sha IS NOT NULL)),
 ADD CONSTRAINT task_outcome_check CHECK (outcome IS NULL OR
  (kind='issue_reproduction' AND outcome IN ('reproduced','not_reproduced','inconclusive')) OR
  (kind='pr_verification' AND outcome IN ('fixed','not_fixed','inconclusive')));
ALTER TABLE execution.run DROP CONSTRAINT run_stage_check;
ALTER TABLE execution.run ADD CONSTRAINT run_stage_check CHECK (stage IN ('reproduction','step_verification','critic','fix_verification'));
ALTER TABLE execution.run_result DROP CONSTRAINT run_result_status_check;
ALTER TABLE execution.run_result ADD CONSTRAINT run_result_status_check CHECK (
 (type='browser-test' AND status IN ('passed','failed','inconclusive')) OR
 (type IN ('issue-reproduction','step-verification','issue-critic') AND status IN ('reproduced','not_reproduced','inconclusive')) OR
 (type='fix-verification' AND status IN ('fixed','not_fixed','inconclusive')));
