CREATE TABLE listing_edits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  package_id uuid NOT NULL REFERENCES packages,
  release_id uuid NOT NULL REFERENCES releases,
  author_id uuid NOT NULL REFERENCES profiles,
  base_revision integer NOT NULL CHECK (base_revision >= 0),
  before_data jsonb NOT NULL,
  proposed_data jsonb NOT NULL,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','approved','rejected','withdrawn','superseded')),
  reviewer_id uuid REFERENCES profiles,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz
);
CREATE UNIQUE INDEX listing_edits_pending_package ON listing_edits(package_id) WHERE state='pending';
CREATE INDEX listing_edits_release_recent ON listing_edits(release_id,created_at DESC,id DESC);
CREATE INDEX listing_edits_pending_queue ON listing_edits(created_at,id) WHERE state='pending';
