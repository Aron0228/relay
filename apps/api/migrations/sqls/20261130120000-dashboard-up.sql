CREATE SCHEMA analytics;

CREATE TABLE analytics.dashboard_refresh (
    workspace_id uuid PRIMARY KEY REFERENCES auth.workspace(id),
    through_day date NOT NULL,
    generated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE analytics.daily_metric (
    workspace_id uuid NOT NULL REFERENCES auth.workspace(id),
    environment_id uuid NOT NULL REFERENCES auth.environment(id),
    day date NOT NULL,
    metrics jsonb NOT NULL,
    generated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (workspace_id, environment_id, day)
);

CREATE TABLE analytics.insight (
    id uuid PRIMARY KEY,
    workspace_id uuid NOT NULL REFERENCES auth.workspace(id),
    environment_id uuid NOT NULL REFERENCES auth.environment(id),
    requested_by uuid NOT NULL REFERENCES auth."user"(id),
    request_id uuid NOT NULL,
    status text NOT NULL CHECK (status IN ('pending', 'completed', 'failed')),
    snapshot jsonb NOT NULL,
    answer jsonb,
    error text,
    expires_at timestamptz NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    completed_at timestamptz,
    recurring boolean NOT NULL DEFAULT false,
    repository_id uuid REFERENCES github.repository(id),
    approved_by uuid REFERENCES auth."user"(id),
    issue_title text,
    issue_body text,
    publication_status text NOT NULL DEFAULT 'unapproved' CHECK (publication_status IN ('unapproved','pending','sending','published','failed')),
    publication_attempts integer NOT NULL DEFAULT 0,
    publication_token uuid,
    publication_expires_at timestamptz,
    publication_next_attempt_at timestamptz,
    publication_uncertain boolean NOT NULL DEFAULT false,
    publication_error text,
    github_url text,
    UNIQUE (workspace_id, requested_by, request_id)
);
CREATE INDEX insight_workspace_created ON analytics.insight(workspace_id, created_at DESC);
CREATE INDEX insight_publication_pending ON analytics.insight(publication_next_attempt_at) WHERE publication_status IN ('pending','failed','sending');
