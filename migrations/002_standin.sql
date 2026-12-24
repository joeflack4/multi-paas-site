-- What the stand-in for Stripe keeps, so that it survives a restart. Unused when Stripe is on.
create table standin_checkouts (
  id text primary key,
  customer_id text not null references payment_customers (customer_id) on delete cascade,
  plan text not null,
  status text not null default 'open' check (status in ('open', 'complete', 'expired')),
  created_at timestamptz not null default now()
);

create table standin_subscriptions (
  id text primary key,
  customer_id text not null references payment_customers (customer_id) on delete cascade,
  plan text not null,
  status text not null,
  cancel_at_period_end boolean not null default false,
  period_ends_at timestamptz not null,
  created_at timestamptz not null default now()
);
