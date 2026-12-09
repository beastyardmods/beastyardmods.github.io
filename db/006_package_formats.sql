ALTER TABLE releases
  ADD COLUMN zip_format text NOT NULL DEFAULT 'legacy' CHECK (zip_format IN ('legacy','mod','thunderstore')),
  ADD COLUMN archive_inspection jsonb,
  ADD COLUMN package_icon_key text,
  ADD COLUMN package_icon_source text CHECK (package_icon_source IN ('upload','import')),
  ADD COLUMN delivered_byte_size bigint CHECK (delivered_byte_size > 0);

ALTER TABLE uploads DROP CONSTRAINT uploads_kind_check;
ALTER TABLE uploads ADD CONSTRAINT uploads_kind_check CHECK (kind IN ('zip','image','avatar','icon'));
ALTER TABLE uploads ADD COLUMN zip_format text CHECK (zip_format IN ('mod','thunderstore'));

CREATE TABLE release_bundles (
  release_id uuid REFERENCES releases ON DELETE CASCADE,
  format text NOT NULL CHECK (format IN ('beastyard','thunderstore')),
  object_key text NOT NULL UNIQUE,
  byte_size bigint NOT NULL CHECK (byte_size > 0),
  PRIMARY KEY (release_id,format)
);
