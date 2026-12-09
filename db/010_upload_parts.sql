-- Set while a large file is arriving in pieces, until storage has joined them.
ALTER TABLE uploads ADD COLUMN multipart_id text;
