CREATE SCHEMA assistant;
CREATE TABLE assistant.conversation (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES auth.workspace(id),
  user_id uuid NOT NULL REFERENCES auth."user"(id),
  title varchar(160) NOT NULL,
  lease_token uuid,
  lease_expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((lease_token IS NULL) = (lease_expires_at IS NULL))
);
CREATE INDEX conversation_owner ON assistant.conversation(workspace_id,user_id,updated_at DESC,id);
CREATE TABLE assistant.message (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES assistant.conversation(id) ON DELETE CASCADE,
  request_id varchar(80) NOT NULL,
  role text NOT NULL CHECK (role IN ('user','assistant')),
  status text NOT NULL CHECK (status IN ('pending','completed','failed')),
  content text NOT NULL DEFAULT '',
  certainty text CHECK (certainty IN ('supported','tentative','insufficient')),
  uncertainties jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(uncertainties)='array'),
  sources jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(sources)='array'),
  tool_calls jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(tool_calls)='array'),
  metrics jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(metrics)='object'),
  model text,
  prompt_version text,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  UNIQUE(conversation_id,request_id,role)
);
CREATE INDEX message_history ON assistant.message(conversation_id,created_at,id);
