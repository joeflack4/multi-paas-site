-- MultiPaaS Control: the private app that the site hands requests to. See docs/design.md.
alter table node_requests
  add column sensitive_data text not null default 'unsure'
    check (sensitive_data in ('none', 'personal', 'financial', 'health', 'unsure')),
  add column node_url text,
  add column control_asked_at timestamptz,   -- When Control was last asked for the state
  drop constraint node_requests_status_check,
  add constraint node_requests_status_check
    check (status in ('received', 'in_review', 'needs_customer', 'setting_up', 'ready', 'declined', 'cancelled'));

-- What Control still has to be told, in order for each account.
create table control_outbox (
  id bigint generated always as identity primary key,
  user_id text not null references "user" (id) on delete cascade,
  kind text not null check (kind in ('request', 'payment')),
  body jsonb not null,          -- Emptied once sent: it holds personal data
  tries integer not null default 0,
  next_try_at timestamptz not null default now(),
  sent_at timestamptz,
  refused text,                 -- Control's error code. It isn't tried again
  created_at timestamptz not null default now(),
  -- What the row was about, which has to be known after the body is emptied
  new_customer boolean not null default false,
  node_id uuid references node_requests (id) on delete cascade,
  payment_hash text not null
);
create unique index on control_outbox (user_id) where new_customer;
create index on control_outbox (user_id, id);
create index on control_outbox (node_id);
create index on control_outbox (next_try_at) where sent_at is null and refused is null;
