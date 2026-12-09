CREATE TABLE worker_status (
  worker_id uuid PRIMARY KEY,
  last_seen timestamptz NOT NULL,
  scanner_ok boolean NOT NULL
);
