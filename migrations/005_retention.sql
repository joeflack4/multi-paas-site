-- What the privacy notice's times are counted from, and when old data was last discarded. See src/retention.ts
create table last_contact (
  user_id text primary key references "user" (id) on delete cascade,
  at timestamptz not null default now()
);
insert into last_contact (user_id) select id from "user";

create table clean_ups (
  id integer primary key default 1 check (id = 1),
  started_at timestamptz not null,
  ended_at timestamptz          -- Null: the last one hasn't ended, or it failed
);
