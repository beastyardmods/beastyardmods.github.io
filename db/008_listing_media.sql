ALTER TABLE uploads ADD COLUMN listing_status text
  CHECK (listing_status IS NULL OR (kind IN ('image','icon') AND listing_status IN ('staged','retired')));
ALTER TABLE uploads ADD COLUMN gallery_position smallint
  CHECK (gallery_position IS NULL OR (kind='image' AND gallery_position BETWEEN 0 AND 7));

CREATE VIEW release_gallery AS
SELECT id,release_id,caption,expected_size,delivery_key,created_at,gallery_position
FROM uploads WHERE kind='image' AND state='processed' AND listing_status IS NULL;
