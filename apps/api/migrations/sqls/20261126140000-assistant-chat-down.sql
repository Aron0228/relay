UPDATE assistant.message SET status='failed' WHERE status='cancelled';
ALTER TABLE assistant.message DROP CONSTRAINT message_status_check;
ALTER TABLE assistant.message ADD CONSTRAINT message_status_check CHECK (status IN ('pending','completed','failed'));
ALTER TABLE assistant.conversation DROP COLUMN deleted_at;
