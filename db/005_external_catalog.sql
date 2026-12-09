CREATE TABLE external_packages (
  upstream_id uuid PRIMARY KEY,
  owner_name text NOT NULL,
  package_name text NOT NULL,
  source_url text NOT NULL,
  latest_version text NOT NULL,
  summary text NOT NULL,
  upstream_updated_at timestamptz NOT NULL,
  deprecated boolean NOT NULL,
  content_warning boolean NOT NULL,
  refreshed_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE external_sync (
  community text PRIMARY KEY CHECK (community='gang-beasts'),
  index_digest text,
  last_success timestamptz,
  next_attempt timestamptz NOT NULL DEFAULT now(),
  failure text
);
