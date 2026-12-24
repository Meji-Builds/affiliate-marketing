-- Tenant-owned domain tables. Cross-table references are composite (workspace_id, id)
-- so a row can never point at another tenant's data, even through a bug in application code.

create table audit_log (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references workspaces on delete cascade,
  actor text not null,
  action text not null,
  target text,
  detail jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index on audit_log (workspace_id, id desc);

create table integrations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces on delete cascade,
  provider text not null,
  label text not null,
  config jsonb not null default '{}',
  secret_enc text,
  status text not null default 'untested' check (status in ('untested','connected','error','disabled')),
  last_checked_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  unique (workspace_id, id),
  unique (workspace_id, provider, label)
);

create table programs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces on delete cascade,
  network text not null,
  external_id text,
  name text not null,
  commission_type text not null default 'percent' check (commission_type in ('percent','flat')),
  commission_value numeric(12,4) check (commission_value >= 0),
  recurring boolean not null default false,
  recurring_months int check (recurring_months > 0),
  cookie_days int check (cookie_days >= 0),
  epc_cents int,
  reversal_rate numeric(5,4) check (reversal_rate between 0 and 1),
  countries text[] not null default '{}',
  redirect_allowed boolean not null default false,
  email_allowed boolean not null default false,
  social_allowed boolean not null default true,
  subid_param text,
  disclosure text,
  restrictions text,
  source text not null default 'manual',
  source_url text,
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  unique (workspace_id, id),
  unique (workspace_id, network, name)
);

create table products (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces on delete cascade,
  program_id uuid not null,
  slug text not null,
  name text not null,
  affiliate_url text not null,
  homepage_url text,
  category text not null,
  description text not null default '',
  price_cents int check (price_cents >= 0),
  currency char(3) not null default 'USD',
  price_period text not null default 'month' check (price_period in ('once','month','year')),
  price_per_seat boolean not null default false,
  free_plan boolean not null default false,
  max_seats int,
  features text[] not null default '{}',
  strengths text[] not null default '{}',
  limitations text[] not null default '{}',
  platforms text[] not null default '{}',
  rating numeric(3,2) check (rating between 0 and 5),
  rating_count int check (rating_count >= 0),
  rating_source text,
  image_url text,
  source text not null default 'manual',
  source_url text,
  verified_at timestamptz,
  available boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id),
  unique (workspace_id, slug),
  foreign key (workspace_id, program_id) references programs (workspace_id, id) on delete cascade
);
create index on products (workspace_id, category);
create index on products using gin (name gin_trgm_ops);

create table catalog_changes (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces on delete cascade,
  entity text not null check (entity in ('product','program')),
  entity_id uuid not null,
  entity_name text not null,
  field text not null,
  old_value text,
  new_value text,
  created_at timestamptz not null default now()
);

create table import_batches (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces on delete cascade,
  kind text not null,
  source text not null,
  is_test boolean not null default false,
  rows_ok int not null default 0,
  rows_updated int not null default 0,
  rows_failed int not null default 0,
  errors jsonb not null default '[]',
  created_by text not null,
  created_at timestamptz not null default now()
);

create table niches (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces on delete cascade,
  name text not null,
  category text not null,
  audience text not null default '',
  country char(2) not null default 'US',
  seasonality numeric(4,3) check (seasonality between 0 and 1),
  content_cost_cents int,
  score numeric(5,1),
  confidence numeric(4,3),
  breakdown jsonb,
  scored_at timestamptz,
  status text not null default 'candidate' check (status in ('candidate','selected','rejected')),
  created_at timestamptz not null default now(),
  unique (workspace_id, id),
  unique (workspace_id, name)
);
create table niche_products (
  workspace_id uuid not null references workspaces on delete cascade,
  niche_id uuid not null,
  product_id uuid not null,
  primary key (niche_id, product_id),
  foreign key (workspace_id, niche_id) references niches (workspace_id, id) on delete cascade,
  foreign key (workspace_id, product_id) references products (workspace_id, id) on delete cascade
);

create table sites (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces on delete cascade,
  niche_id uuid,
  name text not null,
  slug text not null unique check (slug ~ '^[a-z0-9](?:[a-z0-9-]{1,48}[a-z0-9])$'),
  tagline text not null default '',
  template text not null default 'editorial' check (template in ('editorial','directory','compact')),
  theme jsonb not null default '{}',
  language text not null default 'en',
  contact_email text,
  publisher text not null default '',
  voice jsonb not null default '{}',
  nav jsonb not null default '[]',
  robots_extra text not null default '',
  custom_domain citext,
  domain_token text not null default encode(gen_random_bytes(12),'hex'),
  domain_verified_at timestamptz,
  status text not null default 'draft' check (status in ('draft','live','paused')),
  live_release_id uuid,
  created_at timestamptz not null default now(),
  unique (workspace_id, id),
  foreign key (workspace_id, niche_id) references niches (workspace_id, id) on delete set null (niche_id)
);
-- Only a proven claim reserves a name, so nobody can block a domain they do not control.
create unique index sites_verified_domain on sites (custom_domain) where domain_verified_at is not null;
create table site_products (
  workspace_id uuid not null references workspaces on delete cascade,
  site_id uuid not null,
  product_id uuid not null,
  position int not null default 0,
  primary key (site_id, product_id),
  foreign key (workspace_id, site_id) references sites (workspace_id, id) on delete cascade,
  foreign key (workspace_id, product_id) references products (workspace_id, id) on delete cascade
);

create table keywords (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces on delete cascade,
  niche_id uuid not null,
  phrase text not null,
  volume int check (volume >= 0),
  difficulty int check (difficulty between 0 and 100),
  cpc_cents int check (cpc_cents >= 0),
  intent text not null default 'informational',
  cluster text,
  source text not null default 'manual',
  verified boolean not null default false,
  created_at timestamptz not null default now(),
  unique (workspace_id, niche_id, phrase),
  foreign key (workspace_id, niche_id) references niches (workspace_id, id) on delete cascade
);

create table campaigns (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces on delete cascade,
  site_id uuid,
  name text not null,
  goal text not null default '',
  status text not null default 'active' check (status in ('active','paused','ended')),
  budget_cents int not null default 0 check (budget_cents >= 0),
  utm_campaign text not null,
  created_at timestamptz not null default now(),
  unique (workspace_id, id),
  unique (workspace_id, utm_campaign),
  foreign key (workspace_id, site_id) references sites (workspace_id, id) on delete set null (site_id)
);

create table contents (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces on delete cascade,
  site_id uuid not null,
  kind text not null check (kind in ('comparison','guide','review','alternatives','article','tutorial','deals','faq')),
  title text not null,
  slug text not null check (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
  target_keyword text,
  language text not null default 'en',
  brief text not null default '',
  product_ids uuid[] not null default '{}',
  stage text not null default 'research' check (stage in ('research','outline','draft','fact_check','seo_review','quality_review','compliance_review','approval','published','failed')),
  outline jsonb,
  body_md text not null default '',
  meta_title text not null default '',
  meta_description text not null default '',
  sources jsonb not null default '[]',
  checks jsonb not null default '{}',
  provider text,
  revision int not null default 0,
  approved_revision int,
  approved_by text,
  scheduled_at timestamptz,
  published_at timestamptz,
  reviewed_at timestamptz,
  translation_of uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id),
  unique (site_id, language, slug),
  foreign key (workspace_id, site_id) references sites (workspace_id, id) on delete cascade
);
create index on contents (workspace_id, stage);
create table content_versions (
  workspace_id uuid not null references workspaces on delete cascade,
  content_id uuid not null,
  revision int not null,
  title text not null,
  body_md text not null,
  meta_title text not null,
  meta_description text not null,
  author text not null,
  note text not null default '',
  created_at timestamptz not null default now(),
  primary key (content_id, revision),
  foreign key (workspace_id, content_id) references contents (workspace_id, id) on delete cascade
);

create table blobs (
  workspace_id uuid not null references workspaces on delete cascade,
  hash text not null,
  bytes bytea not null,
  primary key (workspace_id, hash)
);
create table media (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces on delete cascade,
  name text not null,
  mime text not null,
  hash text not null,
  size int not null,
  alt text not null default '',
  origin text not null default 'upload',
  created_at timestamptz not null default now(),
  unique (workspace_id, id),
  foreign key (workspace_id, hash) references blobs (workspace_id, hash)
);
create table releases (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces on delete cascade,
  site_id uuid not null,
  number int not null,
  note text not null default '',
  snapshot jsonb not null,
  audit jsonb not null default '{}',
  file_count int not null,
  created_by text not null,
  created_at timestamptz not null default now(),
  unique (workspace_id, id),
  unique (site_id, number),
  foreign key (workspace_id, site_id) references sites (workspace_id, id) on delete cascade
);
alter table sites add foreign key (workspace_id, live_release_id) references releases (workspace_id, id) on delete set null (live_release_id);
create table release_files (
  workspace_id uuid not null references workspaces on delete cascade,
  release_id uuid not null,
  path text not null,
  content_type text not null,
  hash text not null,
  primary key (release_id, path),
  foreign key (workspace_id, release_id) references releases (workspace_id, id) on delete cascade,
  foreign key (workspace_id, hash) references blobs (workspace_id, hash)
);

create table experiments (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces on delete cascade,
  site_id uuid not null,
  name text not null,
  hypothesis text not null,
  element text not null default 'cta_label' check (element in ('cta_label')),
  control text not null,
  variant text not null,
  baseline_rate numeric(6,5) not null check (baseline_rate > 0 and baseline_rate < 1),
  min_effect numeric(6,4) not null check (min_effect > 0),
  sample_per_arm int not null,
  status text not null default 'draft' check (status in ('draft','running','concluded','stopped','rolled_back')),
  outcome text,
  result jsonb,
  started_at timestamptz,
  ended_at timestamptz,
  created_at timestamptz not null default now(),
  unique (workspace_id, id),
  foreign key (workspace_id, site_id) references sites (workspace_id, id) on delete cascade
);
create unique index one_running_experiment on experiments (site_id) where status = 'running';

create table links (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces on delete cascade,
  code text not null unique,
  product_id uuid not null,
  site_id uuid,
  content_id uuid,
  campaign_id uuid,
  placement text not null default '',
  utm jsonb not null default '{}',
  geo_urls jsonb not null default '{}',
  health text not null default 'unknown' check (health in ('unknown','ok','broken','blocked')),
  health_detail text,
  checked_at timestamptz,
  created_at timestamptz not null default now(),
  unique (workspace_id, id),
  foreign key (workspace_id, product_id) references products (workspace_id, id) on delete cascade,
  foreign key (workspace_id, site_id) references sites (workspace_id, id) on delete cascade,
  foreign key (workspace_id, content_id) references contents (workspace_id, id) on delete set null (content_id),
  foreign key (workspace_id, campaign_id) references campaigns (workspace_id, id) on delete set null (campaign_id)
);
create unique index on links (workspace_id, product_id, coalesce(site_id,'00000000-0000-0000-0000-000000000000'), coalesce(content_id,'00000000-0000-0000-0000-000000000000'), coalesce(campaign_id,'00000000-0000-0000-0000-000000000000'), placement);

create table clicks (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces on delete cascade,
  link_id uuid not null,
  product_id uuid not null,
  site_id uuid,
  content_id uuid,
  campaign_id uuid,
  visitor text not null,
  country char(2),
  referrer_host text,
  device text,
  is_bot boolean not null default false,
  bot_reason text,
  experiment_id uuid,
  variant text,
  created_at timestamptz not null default now(),
  unique (workspace_id, id),
  foreign key (workspace_id, link_id) references links (workspace_id, id) on delete cascade
);
create index on clicks (workspace_id, created_at);
create table pageviews (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references workspaces on delete cascade,
  site_id uuid not null,
  content_id uuid,
  path text not null,
  visitor text not null,
  country char(2),
  referrer_host text,
  utm jsonb not null default '{}',
  device text,
  is_bot boolean not null default false,
  bot_reason text,
  experiment_id uuid,
  variant text,
  created_at timestamptz not null default now(),
  foreign key (workspace_id, site_id) references sites (workspace_id, id) on delete cascade
);
create index on pageviews (workspace_id, created_at);
create index on pageviews (experiment_id) where experiment_id is not null;
create table web_vitals (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references workspaces on delete cascade,
  site_id uuid not null,
  path text not null,
  metric text not null check (metric in ('LCP','CLS','INP')),
  value double precision not null,
  created_at timestamptz not null default now(),
  foreign key (workspace_id, site_id) references sites (workspace_id, id) on delete cascade
);
create index on web_vitals (site_id, metric, created_at);

create table conversions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces on delete cascade,
  network text not null,
  external_id text not null,
  batch_id uuid references import_batches on delete set null,
  click_id uuid,
  program_id uuid,
  product_id uuid,
  site_id uuid,
  content_id uuid,
  campaign_id uuid,
  attribution text not null default 'unattributed' check (attribution in ('click_id','unattributed')),
  status text not null check (status in ('pending','approved','paid','reversed')),
  sale_cents bigint not null default 0,
  commission_cents bigint not null,
  currency char(3) not null,
  is_test boolean not null default false,
  occurred_at timestamptz not null,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (workspace_id, network, external_id)
);
create index on conversions (workspace_id, occurred_at);
create table conversion_history (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references workspaces on delete cascade,
  conversion_id uuid not null references conversions on delete cascade,
  old_status text, new_status text not null,
  old_commission_cents bigint, new_commission_cents bigint not null,
  created_at timestamptz not null default now()
);
create table payouts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces on delete cascade,
  network text not null,
  reference text not null,
  amount_cents bigint not null,
  currency char(3) not null,
  period_start date not null,
  period_end date not null,
  created_at timestamptz not null default now(),
  unique (workspace_id, network, reference),
  check (period_end >= period_start)
);

create table search_metrics (
  workspace_id uuid not null references workspaces on delete cascade,
  site_id uuid not null,
  day date not null,
  path text not null,
  query text not null default '',
  clicks int not null,
  impressions int not null,
  position numeric(6,2) not null,
  primary key (site_id, day, path, query),
  foreign key (workspace_id, site_id) references sites (workspace_id, id) on delete cascade
);

create table subscribers (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces on delete cascade,
  site_id uuid not null,
  email citext not null,
  status text not null default 'pending' check (status in ('pending','active','unsubscribed')),
  tags text[] not null default '{}',
  token text not null unique default encode(gen_random_bytes(24),'hex'),
  consent jsonb not null,
  confirmed_at timestamptz,
  unsubscribed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (workspace_id, id),
  unique (site_id, email),
  foreign key (workspace_id, site_id) references sites (workspace_id, id) on delete cascade
);

create table posts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces on delete cascade,
  integration_id uuid,
  channel text not null,
  site_id uuid,
  content_id uuid,
  campaign_id uuid,
  media_id uuid,
  subject text not null default '',
  body text not null,
  link_url text,
  segment_tag text,
  status text not null default 'draft' check (status in ('draft','awaiting_approval','scheduled','sending','sent','failed','unknown','canceled')),
  scheduled_at timestamptz,
  sent_at timestamptz,
  external_id text,
  is_test boolean not null default false,
  error text,
  stats jsonb not null default '{}',
  created_by text not null,
  created_at timestamptz not null default now(),
  unique (workspace_id, id),
  foreign key (workspace_id, integration_id) references integrations (workspace_id, id) on delete set null (integration_id),
  foreign key (workspace_id, site_id) references sites (workspace_id, id) on delete cascade,
  foreign key (workspace_id, content_id) references contents (workspace_id, id) on delete set null (content_id),
  foreign key (workspace_id, campaign_id) references campaigns (workspace_id, id) on delete set null (campaign_id),
  foreign key (workspace_id, media_id) references media (workspace_id, id) on delete set null (media_id)
);
create index on posts (status, scheduled_at);
create table email_sends (
  workspace_id uuid not null references workspaces on delete cascade,
  post_id uuid not null,
  subscriber_id uuid not null,
  status text not null default 'sending' check (status in ('sending','sent','failed','unknown')),
  external_id text,
  created_at timestamptz not null default now(),
  primary key (post_id, subscriber_id),
  foreign key (workspace_id, post_id) references posts (workspace_id, id) on delete cascade,
  foreign key (workspace_id, subscriber_id) references subscribers (workspace_id, id) on delete cascade
);
-- Messages held by the built-in test outbox. Nothing here leaves the platform.
create table outbox_messages (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid references workspaces on delete cascade,
  channel text not null,
  recipient text not null,
  subject text not null default '',
  body text not null,
  created_at timestamptz not null default now()
);

create table cost_ledger (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces on delete cascade,
  kind text not null check (kind in ('ai','infrastructure','traffic','content','other')),
  state text not null default 'settled' check (state in ('reserved','settled','released')),
  amount_micros bigint not null check (amount_micros >= 0),
  provider text,
  model text,
  tokens_in int, tokens_out int,
  agent text,
  site_id uuid, content_id uuid, campaign_id uuid,
  note text not null default '',
  created_at timestamptz not null default now()
);
create index on cost_ledger (workspace_id, created_at);

create table agent_settings (
  workspace_id uuid not null references workspaces on delete cascade,
  agent text not null,
  paused boolean not null default false,
  monthly_limit_cents int not null default 500 check (monthly_limit_cents >= 0),
  primary key (workspace_id, agent)
);
create table agent_runs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces on delete cascade,
  agent text not null,
  status text not null default 'running' check (status in ('running','succeeded','failed','blocked')),
  input jsonb not null,
  output jsonb,
  tool_calls jsonb not null default '[]',
  cost_micros bigint not null default 0,
  workflow_run_id uuid,
  error text,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);
create index on agent_runs (workspace_id, started_at desc);
create table agent_memory (
  workspace_id uuid not null references workspaces on delete cascade,
  agent text not null,
  key text not null,
  value jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, agent, key)
);

create table proposals (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces on delete cascade,
  agent text not null,
  kind text not null,
  target_type text not null,
  target_id uuid,
  title text not null,
  rationale text not null,
  evidence jsonb not null default '{}',
  evidence_level text not null check (evidence_level in ('experiment','observational','rule')),
  priority int not null default 50 check (priority between 0 and 100),
  status text not null default 'open' check (status in ('open','accepted','dismissed','superseded')),
  dedupe_key text not null,
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create unique index on proposals (workspace_id, dedupe_key) where status = 'open';

create table workflows (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces on delete cascade,
  name text not null,
  description text not null default '',
  version int not null default 1,
  definition jsonb not null,
  enabled boolean not null default false,
  last_scheduled_for timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id),
  unique (workspace_id, name)
);
create table workflow_versions (
  workspace_id uuid not null references workspaces on delete cascade,
  workflow_id uuid not null,
  version int not null,
  definition jsonb not null,
  author text not null,
  created_at timestamptz not null default now(),
  primary key (workflow_id, version),
  foreign key (workspace_id, workflow_id) references workflows (workspace_id, id) on delete cascade
);
create table workflow_runs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces on delete cascade,
  workflow_id uuid not null,
  version int not null,
  definition jsonb not null,
  trigger text not null,
  input jsonb not null default '{}',
  status text not null default 'running' check (status in ('running','waiting','paused','succeeded','failed','canceled')),
  depth int not null default 0,
  parent_run_id uuid, parent_node_id text,
  dedupe_key text,
  error text,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  unique (workspace_id, id),
  foreign key (workspace_id, workflow_id) references workflows (workspace_id, id) on delete cascade
);
create unique index on workflow_runs (workflow_id, dedupe_key) where dedupe_key is not null;
create index on workflow_runs (workspace_id, started_at desc);
create table workflow_steps (
  workspace_id uuid not null references workspaces on delete cascade,
  run_id uuid not null,
  node_id text not null,
  status text not null default 'pending' check (status in ('pending','queued','running','waiting','succeeded','failed','skipped')),
  attempt int not null default 0,
  input jsonb, output jsonb,
  branch text,
  error text,
  log jsonb not null default '[]',
  started_at timestamptz, finished_at timestamptz,
  primary key (run_id, node_id),
  foreign key (workspace_id, run_id) references workflow_runs (workspace_id, id) on delete cascade
);

create table approvals (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces on delete cascade,
  action text not null,
  title text not null,
  risk text not null check (risk in ('low','medium','high')),
  reason text not null,
  payload jsonb not null default '{}',
  requested_by text not null,
  status text not null default 'pending' check (status in ('pending','approved','rejected','expired')),
  run_id uuid, node_id text,
  dedupe_key text,
  decided_by text,
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index on approvals (workspace_id, dedupe_key) where status = 'pending' and dedupe_key is not null;

create table jobs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces on delete cascade,
  kind text not null,
  payload jsonb not null default '{}',
  priority int not null default 50,
  status text not null default 'queued' check (status in ('queued','running','succeeded','failed','canceled')),
  attempt int not null default 0,
  crashes int not null default 0,
  max_attempts int not null default 5,
  run_after timestamptz not null default now(),
  lease_until timestamptz,
  lease_token uuid,
  depends_on uuid[] not null default '{}',
  dedupe_key text,
  last_error text,
  result jsonb,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create unique index on jobs (workspace_id, dedupe_key) where dedupe_key is not null;
create index jobs_claim on jobs (priority desc, run_after) where status in ('queued','running');

create table events (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references workspaces on delete cascade,
  name text not null,
  payload jsonb not null default '{}',
  processed_at timestamptz,
  created_at timestamptz not null default now()
);
create index on events (id) where processed_at is null;

create table notifications (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces on delete cascade,
  level text not null default 'info' check (level in ('info','success','warning','critical')),
  title text not null,
  body text not null default '',
  href text,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index on notifications (workspace_id, created_at desc);
create table reports (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces on delete cascade,
  period text not null check (period in ('daily','weekly')),
  starts_on date not null,
  data jsonb not null,
  created_at timestamptz not null default now(),
  unique (workspace_id, period, starts_on)
);
create table api_keys (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces on delete cascade,
  name text not null,
  prefix text not null,
  key_hash text not null unique,
  scopes text[] not null default '{read}',
  last_used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
create table support_tickets (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces on delete cascade,
  subject text not null,
  status text not null default 'open' check (status in ('open','answered','closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id)
);
create table ticket_messages (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces on delete cascade,
  ticket_id uuid not null,
  author text not null,
  from_staff boolean not null default false,
  body text not null,
  created_at timestamptz not null default now(),
  foreign key (workspace_id, ticket_id) references support_tickets (workspace_id, id) on delete cascade
);
-- Remembers the answer to each API write, so a client can repeat a request without repeating its effect.
create table api_requests (
  workspace_id uuid not null references workspaces on delete cascade,
  key text not null,
  fingerprint text not null,
  status int not null,
  response jsonb not null,
  created_at timestamptz not null default now(),
  primary key (workspace_id, key)
);
