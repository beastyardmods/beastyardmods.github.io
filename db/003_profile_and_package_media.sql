ALTER TABLE releases ADD COLUMN icon_key text;
ALTER TABLE uploads ALTER COLUMN release_id DROP NOT NULL;
ALTER TABLE uploads DROP CONSTRAINT uploads_kind_check;
ALTER TABLE uploads ADD CONSTRAINT uploads_kind_check CHECK (kind IN ('zip','image','avatar'));
ALTER TABLE uploads ADD CONSTRAINT uploads_target_check CHECK ((kind='avatar')=(release_id IS NULL));
ALTER TABLE profiles ADD COLUMN avatar_upload_id uuid UNIQUE REFERENCES uploads ON DELETE SET NULL;
