ALTER TABLE execution.task
  DROP CONSTRAINT task_source_check,
  ADD CONSTRAINT task_source_check CHECK (
    (kind = 'issue_reproduction' AND issue_id IS NOT NULL AND pull_request_id IS NULL AND source_comment_id IS NOT NULL AND source_comment_url IS NOT NULL AND schedule_id IS NULL) OR
    (kind = 'pr_verification' AND issue_id IS NULL AND pull_request_id IS NOT NULL AND target_url IS NOT NULL AND base_sha IS NOT NULL AND head_sha IS NOT NULL AND source_comment_id IS NOT NULL AND source_comment_url IS NOT NULL AND schedule_id IS NULL) OR
    (kind = 'general_testing' AND issue_id IS NULL AND pull_request_id IS NULL AND source_comment_id IS NULL AND schedule_id IS NOT NULL AND scheduled_for IS NOT NULL AND target_url IS NOT NULL)
  );
