ALTER TABLE assistant.conversation ADD COLUMN deleted_at timestamptz;
ALTER TABLE assistant.message DROP CONSTRAINT message_status_check;
ALTER TABLE assistant.message ADD CONSTRAINT message_status_check CHECK (status IN ('pending','completed','failed','cancelled'));
