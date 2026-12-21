-- PROTEUS 2035 · Pillar 2 — relational schema (PostgreSQL 14+)
-- Equivalent of the JSON document model in DATA_MODEL.md, for moving off object storage.
-- Migration: read data/orgs, data/runs, data/sources, data/evidence, data/audit and insert row by row.

CREATE TABLE organizations (
  id            text PRIMARY KEY,
  name          text NOT NULL,
  website       text NOT NULL UNIQUE,
  country       text,
  sector        text,
  org_type      text,
  external_ref  text,                     -- PROTEUS Ecosystem Platform identifier (no FK: separate system)
  created_at    timestamptz NOT NULL,
  created_by    jsonb,
  last_run_id   text,
  last_run_at   timestamptz
);

CREATE TABLE research_runs (
  id            text PRIMARY KEY,
  org_id        text NOT NULL REFERENCES organizations(id),
  status        text NOT NULL CHECK (status IN ('running','completed','completed_with_limitations','failed')),
  lang          text NOT NULL,
  created_at    timestamptz NOT NULL,
  created_by    jsonb,
  completed_at  timestamptz,
  config        jsonb NOT NULL,
  steps         jsonb NOT NULL,
  limitations   jsonb NOT NULL DEFAULT '[]',
  gaps          jsonb NOT NULL DEFAULT '{}',
  conflicts     jsonb NOT NULL DEFAULT '[]',
  summary       jsonb,
  opportunities jsonb NOT NULL DEFAULT '{}',
  usage         jsonb
);
CREATE INDEX research_runs_org ON research_runs (org_id, created_at DESC);

CREATE TABLE sources (
  id              text PRIMARY KEY,
  org_id          text NOT NULL REFERENCES organizations(id),
  run_id          text NOT NULL REFERENCES research_runs(id),
  url             text NOT NULL,
  title           text,
  publisher       text,
  published_date  text,                   -- as reported; may be partial (YYYY or YYYY-MM)
  retrieved_at    timestamptz NOT NULL,
  method          text NOT NULL,          -- site_observation | grounded_search | direct_retrieval
  origin          text NOT NULL DEFAULT 'public' CHECK (origin IN ('public','internal')),
  page_type       text,
  reliability_tier text NOT NULL,
  reliability_note text,
  UNIQUE (run_id, url)
);

CREATE TABLE evidence (
  id                  text PRIMARY KEY,
  org_id              text NOT NULL REFERENCES organizations(id),
  run_id              text NOT NULL REFERENCES research_runs(id),
  category            text NOT NULL,
  finding             text NOT NULL,
  evidence_type       text NOT NULL CHECK (evidence_type IN ('observed_fact','organizational_claim','ai_inference')),
  stage               text CHECK (stage IN ('deployed','pilot','announced')),
  reported_date       text,
  primary_source_id   text REFERENCES sources(id),
  excerpt             text,
  excerpt_kind        text NOT NULL CHECK (excerpt_kind IN ('verbatim','ai_summary')),
  reliability_tier    text NOT NULL,
  ai_generated        boolean NOT NULL,
  ai_interpretation   text,
  method              text NOT NULL,
  origin              text NOT NULL DEFAULT 'public' CHECK (origin IN ('public','internal')),
  flags               text[] NOT NULL DEFAULT '{}',
  verification_status text NOT NULL DEFAULT 'unverified' CHECK (verification_status IN ('unverified','verified','rejected')),
  reviewed_by         jsonb,
  reviewed_at         timestamptz,
  created_at          timestamptz NOT NULL
);
CREATE INDEX evidence_run ON evidence (run_id, category);
CREATE INDEX evidence_org_status ON evidence (org_id, verification_status);

CREATE TABLE evidence_sources (
  evidence_id text NOT NULL REFERENCES evidence(id) ON DELETE CASCADE,
  source_id   text NOT NULL REFERENCES sources(id),
  position    int  NOT NULL,
  PRIMARY KEY (evidence_id, source_id)
);
CREATE INDEX evidence_sources_source ON evidence_sources (source_id);

CREATE TABLE reviewer_comments (
  id          bigserial PRIMARY KEY,
  evidence_id text NOT NULL REFERENCES evidence(id) ON DELETE CASCADE,
  user_id     text NOT NULL,
  author      text NOT NULL,
  text        text NOT NULL,
  created_at  timestamptz NOT NULL
);
CREATE INDEX reviewer_comments_evidence ON reviewer_comments (evidence_id);

CREATE TABLE users (
  id          text PRIMARY KEY,
  name        text NOT NULL,
  role        text NOT NULL CHECK (role IN ('admin','analyst','reviewer','org_rep')),
  org_ids     text[],
  token_hash  text NOT NULL UNIQUE,
  disabled    boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL
);

CREATE TABLE audit_events (
  id        text PRIMARY KEY,
  at        timestamptz NOT NULL,
  scope     text NOT NULL,                -- organization id or 'system'
  event     text NOT NULL,
  actor     jsonb,
  details   jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX audit_events_scope ON audit_events (scope, at DESC);

CREATE TABLE settings (
  id    int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  value jsonb NOT NULL
);
