CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TABLE "user" (
  id text PRIMARY KEY,
  name text NOT NULL,
  email text NOT NULL UNIQUE,
  email_verified boolean NOT NULL DEFAULT false,
  image text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE session (
  id text PRIMARY KEY, token text NOT NULL UNIQUE, user_id text NOT NULL REFERENCES "user" ON DELETE CASCADE,
  expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(), ip_address text, user_agent text
);
CREATE INDEX auth_session_user ON session(user_id);
CREATE TABLE account (
  id text PRIMARY KEY, account_id text NOT NULL, provider_id text NOT NULL,
  user_id text NOT NULL REFERENCES "user" ON DELETE CASCADE, access_token text, refresh_token text, id_token text,
  access_token_expires_at timestamptz, refresh_token_expires_at timestamptz, scope text, password text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider_id, account_id)
);
CREATE INDEX account_user ON account(user_id);
CREATE TABLE verification (
  id text PRIMARY KEY, identifier text NOT NULL, value text NOT NULL, expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX verification_identifier ON verification(identifier);

CREATE TABLE profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id text UNIQUE REFERENCES "user" ON DELETE SET NULL,
  handle text UNIQUE NOT NULL CHECK (handle ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'),
  name text NOT NULL, bio text NOT NULL DEFAULT '', website text,
  role text NOT NULL DEFAULT 'member' CHECK (role IN ('member','moderator','admin')),
  sanction text CHECK (sanction IN ('suspended','banned')), suspended_until timestamptz,
  deleted_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE teams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), slug text UNIQUE NOT NULL, name text NOT NULL,
  bio text NOT NULL DEFAULT '', personal boolean NOT NULL DEFAULT false, archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE team_members (
  team_id uuid REFERENCES teams ON DELETE CASCADE, profile_id uuid REFERENCES profiles,
  role text NOT NULL CHECK (role IN ('owner','collaborator')), PRIMARY KEY (team_id,profile_id)
);
CREATE INDEX team_members_profile ON team_members(profile_id);
CREATE TABLE team_invites (
  team_id uuid REFERENCES teams ON DELETE CASCADE, profile_id uuid REFERENCES profiles,
  created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(team_id,profile_id)
);
CREATE TABLE packages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), team_id uuid NOT NULL REFERENCES teams,
  created_by uuid NOT NULL REFERENCES profiles, slug text NOT NULL, category text NOT NULL
    CHECK(category IN ('map','gameplay','cosmetic','tool','library','audio','modpack')),
  featured_at timestamptz, deprecated_at timestamptz, hidden_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(team_id,slug)
);
CREATE TABLE releases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), package_id uuid NOT NULL REFERENCES packages,
  created_by uuid NOT NULL REFERENCES profiles, version text,
  state text NOT NULL DEFAULT 'draft' CHECK(state IN ('draft','submitted','validating','validation_failed','review','changes_requested','rejected','approved','published','withdrawn','takedown')),
  revision integer NOT NULL DEFAULT 0, data jsonb NOT NULL DEFAULT '{}',
  manifest jsonb, validation jsonb, review_note text, reviewer_id uuid REFERENCES profiles, review_at timestamptz,
  object_key text, object_version text, sha256 text, byte_size bigint CHECK(byte_size > 0), delivery_key text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), published_at timestamptz
);
CREATE INDEX release_package ON releases(package_id, published_at DESC);
CREATE INDEX release_review ON releases(state, updated_at);
CREATE UNIQUE INDEX release_version ON releases(package_id,version)
  WHERE state IN ('approved','published','withdrawn','takedown');
CREATE TABLE dependencies (
  release_id uuid REFERENCES releases ON DELETE CASCADE, target_id uuid REFERENCES packages,
  external_ref text, constraint_text text NOT NULL, optional boolean NOT NULL DEFAULT false,
  CHECK ((target_id IS NULL) <> (external_ref IS NULL)),
  UNIQUE NULLS NOT DISTINCT(release_id,target_id,external_ref)
);
CREATE TABLE uploads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_id uuid NOT NULL REFERENCES profiles,
  release_id uuid NOT NULL REFERENCES releases, kind text NOT NULL CHECK(kind IN ('zip','image')),
  expected_size bigint NOT NULL CHECK(expected_size > 0), caption text NOT NULL DEFAULT '',
  state text NOT NULL DEFAULT 'ready' CHECK(state IN ('ready','streaming','stored','processed','failed')),
  object_key text UNIQUE, object_version text, sha256 text, delivery_key text, error text,
  expires_at timestamptz NOT NULL DEFAULT now() + interval '15 minutes',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX uploads_owner ON uploads(owner_id,created_at);
CREATE INDEX uploads_release ON uploads(release_id);
CREATE TABLE verification_evidence (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), release_id uuid NOT NULL REFERENCES releases,
  reviewer_id uuid NOT NULL REFERENCES profiles,
  status text NOT NULL CHECK(status IN ('unverified','community_tested','verified','needs_attention','broken')),
  game_version text NOT NULL, loader_version text NOT NULL, platform text NOT NULL,
  steps text NOT NULL, result text NOT NULL, tested_at timestamptz NOT NULL, recorded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX evidence_release ON verification_evidence(release_id,recorded_at DESC,id);
CREATE TABLE supported_targets (
  game_version text PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), package_id uuid NOT NULL REFERENCES packages,
  profile_id uuid NOT NULL REFERENCES profiles, rating smallint NOT NULL CHECK(rating BETWEEN 1 AND 5),
  body text NOT NULL, hidden_at timestamptz, updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE(package_id,profile_id)
);
CREATE TABLE review_votes (
  review_id uuid REFERENCES reviews ON DELETE CASCADE, profile_id uuid REFERENCES profiles,
  PRIMARY KEY(review_id,profile_id)
);
CREATE TABLE threads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), package_id uuid NOT NULL REFERENCES packages,
  profile_id uuid NOT NULL REFERENCES profiles, kind text NOT NULL CHECK(kind IN ('issue','discussion')),
  title text NOT NULL, body text NOT NULL, diagnostics text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'open' CHECK(status IN ('open','investigating','fixed','cannot_reproduce','closed')),
  hidden_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX threads_package ON threads(package_id,created_at DESC);
CREATE TABLE comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), thread_id uuid NOT NULL REFERENCES threads,
  profile_id uuid NOT NULL REFERENCES profiles, body text NOT NULL,
  hidden_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX comments_thread ON comments(thread_id,created_at);
CREATE TABLE confirmations (
  thread_id uuid REFERENCES threads, profile_id uuid REFERENCES profiles, PRIMARY KEY(thread_id,profile_id)
);
CREATE TABLE reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), reporter_id uuid NOT NULL REFERENCES profiles,
  target_kind text NOT NULL CHECK(target_kind IN ('package','review','thread','comment','profile')),
  target_id uuid NOT NULL, category text NOT NULL, evidence text NOT NULL,
  outcome text, resolved_by uuid REFERENCES profiles, resolved_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX open_report ON reports(reporter_id,target_kind,target_id) WHERE resolved_at IS NULL;
CREATE TABLE appeals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), author_id uuid NOT NULL REFERENCES profiles,
  action_id bigint NOT NULL, body text NOT NULL, outcome text, reviewer_id uuid REFERENCES profiles,
  resolved_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(author_id,action_id)
);
CREATE TABLE audit_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, actor_id uuid REFERENCES profiles,
  action text NOT NULL, target_kind text NOT NULL, target_id uuid NOT NULL,
  reason text NOT NULL, data jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_target ON audit_events(target_kind,target_id);
ALTER TABLE appeals ADD FOREIGN KEY(action_id) REFERENCES audit_events;
CREATE TABLE collections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_id uuid NOT NULL REFERENCES profiles,
  title text NOT NULL, description text NOT NULL, public boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE collection_items (
  collection_id uuid REFERENCES collections ON DELETE CASCADE, package_id uuid REFERENCES packages,
  position integer NOT NULL CHECK(position >= 0), PRIMARY KEY(collection_id,package_id), UNIQUE(collection_id,position)
);
CREATE TABLE favorites (
  profile_id uuid REFERENCES profiles, package_id uuid REFERENCES packages, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(profile_id,package_id)
);
CREATE INDEX favorites_package ON favorites(package_id);
CREATE TABLE follows (
  profile_id uuid REFERENCES profiles, team_id uuid REFERENCES teams, PRIMARY KEY(profile_id,team_id)
);
CREATE INDEX follows_team ON follows(team_id);
CREATE TABLE notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), profile_id uuid NOT NULL REFERENCES profiles,
  event_key text, title text NOT NULL, href text NOT NULL, read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(profile_id,event_key)
);
CREATE INDEX notifications_profile ON notifications(profile_id,created_at DESC);
CREATE TABLE download_events (
  release_id uuid REFERENCES releases, day date NOT NULL, visitor text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(release_id,day,visitor)
);
CREATE INDEX downloads_day ON download_events(day);
CREATE TABLE announcements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), author_id uuid NOT NULL REFERENCES profiles,
  title text NOT NULL, body text NOT NULL, published_at timestamptz NOT NULL DEFAULT now(), withdrawn_at timestamptz
);
CREATE TABLE preferences (
  profile_id uuid PRIMARY KEY REFERENCES profiles, browse_view text CHECK(browse_view IN ('grid','list'))
);
CREATE TABLE search_history (
  profile_id uuid REFERENCES profiles, query text, searched_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(profile_id,query)
);
CREATE TABLE rate_limits (
  bucket text NOT NULL, window_key bigint NOT NULL, hits integer NOT NULL, PRIMARY KEY(bucket, window_key)
);
CREATE TABLE outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), kind text NOT NULL, payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), sent_at timestamptz
);
CREATE INDEX outbox_unsent ON outbox(created_at) WHERE sent_at IS NULL;

CREATE TABLE catalog_search (
  package_id uuid PRIMARY KEY REFERENCES packages, release_id uuid UNIQUE NOT NULL REFERENCES releases,
  name text NOT NULL, searchable text NOT NULL, document tsvector GENERATED ALWAYS AS
    (to_tsvector('simple', searchable)) STORED
);
CREATE INDEX catalog_document ON catalog_search USING gin(document);
CREATE INDEX catalog_trigrams ON catalog_search USING gin(searchable gin_trgm_ops);
CREATE INDEX catalog_name_trigrams ON catalog_search USING gin(name gin_trgm_ops);

CREATE VIEW release_trust AS
SELECT r.id, CASE
  WHEN p.deprecated_at IS NOT NULL THEN 'deprecated'
  WHEN e.status IN ('verified','community_tested') AND
    (e.tested_at < now() - interval '180 days' OR
      (EXISTS(SELECT 1 FROM supported_targets) AND NOT EXISTS(SELECT 1 FROM supported_targets t WHERE t.game_version=e.game_version)))
    THEN 'outdated'
  ELSE coalesce(e.status,'unverified') END AS trust,
  e.tested_at, e.recorded_at
FROM releases r JOIN packages p ON p.id=r.package_id
LEFT JOIN LATERAL (SELECT status,tested_at,recorded_at,game_version FROM verification_evidence
  WHERE release_id=r.id ORDER BY recorded_at DESC,id DESC LIMIT 1) e ON true;

CREATE VIEW public_catalog AS
SELECT p.id,p.slug,p.team_id,p.category,p.featured_at,p.deprecated_at,p.created_by,
  t.slug AS namespace,t.name AS creator,t.personal,
  r.id AS release_id,r.version,r.data,r.byte_size,r.published_at,
  (SELECT min(first_release.published_at) FROM releases first_release WHERE first_release.package_id=p.id) AS first_published,
  v.trust,v.tested_at,v.recorded_at,
  coalesce(dl.total,0)::int AS downloads,coalesce(dl.week,0)::int AS weekly,coalesce(dl.month,0)::int AS monthly,
  coalesce(rv.total,0)::int AS review_count,rv.average::float AS rating,
  (SELECT count(*)::int FROM favorites f WHERE f.package_id=p.id) AS favorite_count,
  (SELECT count(*)::int FROM threads th WHERE th.package_id=p.id AND th.hidden_at IS NULL)
    + (SELECT count(*)::int FROM comments c JOIN threads th ON th.id=c.thread_id
      WHERE th.package_id=p.id AND th.hidden_at IS NULL AND c.hidden_at IS NULL) AS discussion_count
FROM catalog_search s JOIN packages p ON p.id=s.package_id JOIN teams t ON t.id=p.team_id
JOIN releases r ON r.id=s.release_id JOIN release_trust v ON v.id=r.id
LEFT JOIN LATERAL (SELECT count(*) AS total, count(*) FILTER (WHERE d.day >= current_date-6) AS week,
  count(*) FILTER (WHERE d.day >= current_date-29) AS month FROM download_events d
  JOIN releases dr ON dr.id=d.release_id WHERE dr.package_id=p.id) dl ON true
LEFT JOIN LATERAL (SELECT count(*) AS total,avg(rating) AS average FROM reviews WHERE package_id=p.id AND hidden_at IS NULL) rv ON true
WHERE p.hidden_at IS NULL AND r.state='published';
