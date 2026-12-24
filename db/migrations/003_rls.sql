-- The application connects as affiliateos_app, which cannot bypass row level security.
-- Every tenant query runs inside a transaction that sets app.workspace_id. With no setting,
-- current_setting(..., true) is null or '' and no rows are visible.
do $$ begin
  if not exists (select from pg_roles where rolname = 'affiliateos_app') then
    create role affiliateos_app nologin nobypassrls;
  end if;
end $$;

create function current_workspace() returns uuid language sql stable as
$$ select nullif(current_setting('app.workspace_id', true), '')::uuid $$;

do $$ declare t text; begin
  for t in
    select c.table_name from information_schema.columns c
    join information_schema.tables b on b.table_name = c.table_name and b.table_schema = c.table_schema
    where c.table_schema = 'public' and c.column_name = 'workspace_id' and b.table_type = 'BASE TABLE'
      and c.table_name not in ('sessions','memberships','invites')
  loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy tenant on %I using (workspace_id = current_workspace()) with check (workspace_id = current_workspace())', t);
    execute format('grant select, insert, update, delete on %I to affiliateos_app', t);
  end loop;
end $$;

-- Append-only or system-written tables.
revoke update, delete on audit_log, conversion_history from affiliateos_app;
revoke insert, update, delete on subscriptions, invoices from affiliateos_app;

alter table workspaces enable row level security;
create policy tenant on workspaces using (id = current_workspace());
grant select on workspaces to affiliateos_app;
-- referral_code, kind and is_marketplace are changed only by the system role.
grant update (name, currency, automation_mode, autopilot_actions, stopped_at, stop_reason, ai_budget_cents, branding, onboarding_dismissed) on workspaces to affiliateos_app;
grant select on plans, system_flags to affiliateos_app;
grant usage on all sequences in schema public to affiliateos_app;

-- A referrer can read its own referrals (the reward is part of its AI credits), and nothing else.
alter table referrals enable row level security;
create policy tenant_referrer on referrals using (referrer_workspace_id = current_workspace());
grant select on referrals to affiliateos_app;
