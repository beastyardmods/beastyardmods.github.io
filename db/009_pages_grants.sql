CREATE TABLE pages_grants (
  hash text PRIMARY KEY,
  session_id text NOT NULL REFERENCES session(id) ON DELETE CASCADE,
  challenge text,
  expires_at timestamptz NOT NULL
);
CREATE INDEX pages_grants_session ON pages_grants(session_id);
CREATE INDEX pages_grants_expiry ON pages_grants(expires_at);
