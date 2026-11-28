-- Run once in YOUR EXISTING DoorKnockMap Supabase project > SQL Editor.
-- These tables are private. They deliberately have no client-facing RLS policies.
-- Only the server's secret service_role key may access them.
create table if not exists public.d2d_quote_state (
  request_id uuid primary key,
  user_id uuid not null,
  request_payload jsonb not null,
  status text not null default 'processing'
    check (status in ('processing','created','partial','review_required')),
  customer_id text,
  estimate_ids jsonb not null default '[]'::jsonb,
  message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.d2d_quote_catalog (
  id text primary key check (id = 'main'),
  catalog jsonb not null,
  updated_at timestamptz not null default now()
);
create table if not exists public.d2d_customer_index (
  contact_key text primary key,
  customer_id text not null,
  created_at timestamptz not null default now()
);
alter table public.d2d_quote_state enable row level security;
alter table public.d2d_quote_catalog enable row level security;
alter table public.d2d_customer_index enable row level security;
revoke all on public.d2d_quote_state from anon, authenticated;
revoke all on public.d2d_quote_catalog from anon, authenticated;
revoke all on public.d2d_customer_index from anon, authenticated;
grant select,insert,update on public.d2d_quote_state to service_role;
grant select,insert,update on public.d2d_quote_catalog to service_role;
grant select,insert,update on public.d2d_customer_index to service_role;
-- Data is never deleted automatically: retain the ledger to prevent duplicate
-- estimates when the same request is submitted again after a long delay.
