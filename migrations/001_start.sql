-- Better Auth's own tables, as its compileMigrations() writes them (better-auth 1.7).
create table "user" ("id" text not null primary key, "name" text not null, "email" text not null unique, "emailVerified" boolean not null, "image" text, "createdAt" timestamptz default CURRENT_TIMESTAMP not null, "updatedAt" timestamptz default CURRENT_TIMESTAMP not null);
create table "session" ("id" text not null primary key, "expiresAt" timestamptz not null, "token" text not null unique, "createdAt" timestamptz default CURRENT_TIMESTAMP not null, "updatedAt" timestamptz not null, "ipAddress" text, "userAgent" text, "userId" text not null references "user" ("id") on delete cascade);
create table "account" ("id" text not null primary key, "accountId" text not null, "providerId" text not null, "userId" text not null references "user" ("id") on delete cascade, "accessToken" text, "refreshToken" text, "idToken" text, "accessTokenExpiresAt" timestamptz, "refreshTokenExpiresAt" timestamptz, "scope" text, "password" text, "createdAt" timestamptz default CURRENT_TIMESTAMP not null, "updatedAt" timestamptz not null);
create table "verification" ("id" text not null primary key, "identifier" text not null, "value" text not null, "expiresAt" timestamptz not null, "createdAt" timestamptz default CURRENT_TIMESTAMP not null, "updatedAt" timestamptz default CURRENT_TIMESTAMP not null);
create index "session_userId_idx" on "session" ("userId");
create index "account_userId_idx" on "account" ("userId");
create index "verification_identifier_idx" on "verification" ("identifier");

-- Sign-up is by invitation. Only a hash of the link's token is kept.
create table invites (
  token_hash text primary key,
  email text not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

-- One payment customer for each account, for each kind of payment (stand-in, test, live).
create table payment_customers (
  user_id text not null references "user" (id) on delete cascade,
  mode text not null check (mode in ('standin', 'test', 'live')),
  customer_id text not null unique,
  open_checkout_id text,
  primary key (user_id, mode)
);

create table subscriptions (
  id text primary key,
  customer_id text not null references payment_customers (customer_id) on delete cascade,
  plan text,                    -- Null: a price that isn't one of our plans
  status text not null,         -- Stripe's word for it
  ends_at timestamptz,          -- Set when it's cancelled and still runs until then
  period_ends_at timestamptz,
  updated_at timestamptz not null default now()
);
create index on subscriptions (customer_id);

-- Payment messages already handled, so that a repeat does nothing.
create table payment_events (
  id text primary key,
  type text not null,
  handled_at timestamptz not null default now()
);

create table node_requests (
  id uuid primary key default gen_random_uuid(),
  user_id text not null references "user" (id) on delete cascade,
  form_id uuid not null,        -- The same form sent twice is one request
  name text not null,
  purpose text not null,
  expected_use text not null,
  data_location text not null,
  status text not null default 'received'
    check (status in ('received', 'in_review', 'setting_up', 'ready', 'declined')),
  note text,                    -- From Joe to the client
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, form_id)
);

create table rate_limits (
  key text not null,            -- What, and a keyed hash of who. Never an address or email itself
  window_start timestamptz not null,
  count integer not null default 0,
  primary key (key, window_start)
);
