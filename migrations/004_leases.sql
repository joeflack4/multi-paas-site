-- A lock that no connection has to be held for. It runs out by itself.
create table leases (
  key text primary key,
  token uuid not null,
  until timestamptz not null
);

-- Where an account has signed in rightly, so that others who try its email can't lock its owner out.
create table known_sign_ins (
  key text primary key,         -- A keyed hash of email and address. Never the values
  at timestamptz not null default now()
);
