-- 16: a one-off "thank you" email that sends itself at a set time.
-- Run this once in the Supabase SQL Editor. It is safe to run again (it never adds the email twice).
-- Sends tonight, Sat 5 Dec 2026, 10:00pm Melbourne time, to Maroondah Carols sign-ups who chose email.
-- To CANCEL it before it sends:  update broadcasts set status = 'cancelled' where key = 'carols-thanks';

create table if not exists broadcasts (
  key      text primary key,
  area     text not null references areas(id) on delete cascade,
  event    bigint not null references events(id) on delete cascade,
  send_at  timestamptz not null,
  subject  text not null,
  groups   jsonb not null,                       -- the business names, in groups (one group per paragraph)
  status   text not null default 'waiting' check (status in ('waiting','sending','sent','cancelled'))
);
create table if not exists broadcast_log (
  key    text not null references broadcasts(key) on delete cascade,
  code   text not null,
  at     timestamptz not null default now(),
  ok     boolean not null,
  note   text not null default '',
  primary key (key, code)
);
alter table broadcasts enable row level security;
alter table broadcast_log enable row level security;       -- no policies: only the server's secret key can read or write these
revoke all on broadcasts, broadcast_log from anon, authenticated;

do $$
declare ev bigint;
begin
  select id into ev from events where area = 'croydon' and name = 'Maroondah Carols' order by id desc limit 1;
  if ev is null then raise exception 'Run 14_maroondah_carols.sql first: the Maroondah Carols event does not exist yet.'; end if;
  insert into broadcasts(key, area, event, send_at, subject, groups) values (
    'carols-thanks', 'croydon', ev,
    timestamptz '2026-12-05 22:00:00 Australia/Melbourne',
    'Thank you for choosing to Scan, Spin & Win with Croydon Main Street',
    jsonb_build_array(
      jsonb_build_array('Amazed Nails and Head Spa','Ellie Beauty Bar','Glamor Nailz Bar','Luxe Retreat Spa Beauty & Wellness','The Barber Master','Amore Nail Salon'),
      jsonb_build_array('Kofi Beans'),
      jsonb_build_array('RT Coffeeworks'),
      jsonb_build_array('Littorio''s Café','Susies Stuff','Croydon Bakehouse','Camera House','Rangoon City Mart','Mastika','Croydon Newsagency','European Grocery Store','Finesse Creations','Hannah''s Grocery Store')
    )
  ) on conflict (key) do nothing;
end $$;
