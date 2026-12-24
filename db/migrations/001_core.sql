-- Core identity, tenancy, billing and platform tables.
-- Tenant tables carry workspace_id and are protected by row level security (see 003_rls.sql).
create extension if not exists citext;
create extension if not exists pg_trgm;
create extension if not exists pgcrypto;

create table users (
  id uuid primary key default gen_random_uuid(),
  email citext not null unique,
  name text not null check (length(name) between 1 and 120),
  password_hash text not null,
  is_superadmin boolean not null default false,
  email_verified_at timestamptz,
  theme text not null default 'system' check (theme in ('system','light','dark')),
  created_at timestamptz not null default now()
);
create table sessions (
  token_hash text primary key,
  user_id uuid not null references users on delete cascade,
  workspace_id uuid,
  user_agent text,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index on sessions (user_id);
create table auth_tokens (
  token_hash text primary key,
  user_id uuid not null references users on delete cascade,
  kind text not null check (kind in ('reset','verify')),
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create table workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 1 and 80),
  kind text not null default 'saas' check (kind in ('owner','saas')),
  currency char(3) not null default 'USD',
  automation_mode text not null default 'assisted' check (automation_mode in ('manual','assisted','autopilot')),
  autopilot_actions text[] not null default '{}',
  stopped_at timestamptz,
  stop_reason text,
  ai_budget_cents int not null default 2000 check (ai_budget_cents >= 0),
  branding jsonb not null default '{}',
  referral_code text not null unique default encode(gen_random_bytes(5),'hex'),
  is_marketplace boolean not null default false,
  onboarding_dismissed boolean not null default false,
  created_at timestamptz not null default now()
);
-- Only one workspace can feed the public marketplace.
create unique index one_marketplace on workspaces (is_marketplace) where is_marketplace;
alter table sessions add foreign key (workspace_id) references workspaces on delete set null;

create table memberships (
  workspace_id uuid not null references workspaces on delete cascade,
  user_id uuid not null references users on delete cascade,
  role text not null check (role in ('owner','admin','editor','viewer')),
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);
create index on memberships (user_id);
create table invites (
  token_hash text primary key,
  workspace_id uuid not null references workspaces on delete cascade,
  email citext not null,
  role text not null check (role in ('admin','editor','viewer')),
  expires_at timestamptz not null,
  accepted_at timestamptz,
  created_at timestamptz not null default now()
);

-- Billing: written only by the system role (webhooks, admin), readable by the tenant.
create table plans (
  id text primary key,
  name text not null,
  price_cents int not null check (price_cents >= 0),
  currency char(3) not null default 'USD',
  interval text not null default 'month' check (interval in ('month','year')),
  trial_days int not null default 0,
  entitlements jsonb not null,
  provider_prices jsonb not null default '{}',
  active boolean not null default true,
  sort int not null default 0
);
create table subscriptions (
  workspace_id uuid primary key references workspaces on delete cascade,
  plan_id text not null references plans,
  provider text not null,
  provider_customer_id text,
  provider_subscription_id text,
  status text not null check (status in ('trialing','active','past_due','canceled','free')),
  current_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  pending_plan_id text references plans,
  provider_event_at timestamptz,
  updated_at timestamptz not null default now()
);
create unique index on subscriptions (provider, provider_subscription_id) where provider_subscription_id is not null;
create table invoices (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces on delete cascade,
  provider text not null,
  external_id text not null,
  amount_cents bigint not null,
  currency char(3) not null,
  status text not null,
  is_test boolean not null default false,
  hosted_url text,
  issued_at timestamptz not null default now(),
  unique (provider, external_id)
);
create table webhook_events (
  provider text not null,
  event_id text not null,
  type text not null,
  status text not null default 'processed',
  received_at timestamptz not null default now(),
  primary key (provider, event_id)
);
create table usage_counters (
  workspace_id uuid not null references workspaces on delete cascade,
  metric text not null,
  period date not null,
  used bigint not null default 0,
  primary key (workspace_id, metric, period)
);
create table referrals (
  id uuid primary key default gen_random_uuid(),
  referrer_workspace_id uuid not null references workspaces on delete cascade,
  referred_workspace_id uuid not null unique references workspaces on delete cascade,
  status text not null default 'signed_up' check (status in ('signed_up','converted')),
  reward_credits int not null default 0,
  created_at timestamptz not null default now(),
  check (referrer_workspace_id <> referred_workspace_id)
);

-- Platform plumbing
create table system_flags (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);
insert into system_flags (key, value) values ('global_stop', 'false');
create table rate_limits (
  key text not null,
  window_start timestamptz not null,
  count int not null default 1,
  primary key (key, window_start)
);
create table worker_heartbeats (
  worker_id text primary key,
  started_at timestamptz not null default now(),
  beat_at timestamptz not null default now()
);

insert into plans (id, name, price_cents, trial_days, sort, entitlements) values
 ('free','Free',0,0,0,'{"sites":1,"content_per_month":10,"ai_credits":0,"members":1,"workflows":2,"api_access":false,"white_label":false,"custom_domains":false,"autopilot":false}'),
 ('starter','Starter',2900,14,1,'{"sites":3,"content_per_month":60,"ai_credits":500,"members":3,"workflows":10,"api_access":false,"white_label":false,"custom_domains":true,"autopilot":false}'),
 ('growth','Growth',9900,14,2,'{"sites":15,"content_per_month":400,"ai_credits":3000,"members":10,"workflows":50,"api_access":true,"white_label":false,"custom_domains":true,"autopilot":true}'),
 ('scale','Scale',29900,0,3,'{"sites":-1,"content_per_month":-1,"ai_credits":12000,"members":-1,"workflows":-1,"api_access":true,"white_label":true,"custom_domains":true,"autopilot":true}');
