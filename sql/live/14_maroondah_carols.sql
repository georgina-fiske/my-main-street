-- Maroondah Carols: run this ONE file in a NEW query in the Supabase SQL Editor. It does not delete anything.
-- It (1) adds what a street needs to run a second event, (2) starts "Maroondah Carols" for Croydon, and (3) tidies the shop message.
--   * Event date: Saturday 5 December 2026. Change it any time in Admin > Key details > Event date.
--   * Coupons work straight away and until 31 January 2027.
--   * The festival's sign-ups are kept. The prize budget and every prize's cap start fresh for the Carols.
--   * Your printed QR codes still work: they point to the street's address, not to an event.
-- Safe to run twice.

create or replace function _cur_event(a text) returns bigint
language sql stable security definer set search_path = public as $$
  select id from events where area = a order by starts_on desc, id desc limit 1
$$;

create or replace function award_prize(p_code text, p_prize bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s signups; p prizes; ev events; spent int; lim int;
begin
  select * into s from signups where code = upper(_clean(p_code, 12)) for update;
  if not found then return _err('No one has that code.'); end if;
  if not _can_desk(s.area) then return _err('Please log in with a staff account.'); end if;
  if s.event is distinct from _cur_event(s.area) then
    return _err('This sign-up is from an earlier event, so it cannot win a prize now.');
  end if;
  if s.prize is not null then
    -- the same tap sent twice (a slow connection retrying) is fine
    if (s.prize->>'id')::bigint = p_prize and s.spun_at > now() - interval '2 minutes' then
      return jsonb_build_object('ok', true, 'again', true);
    end if;
    return _err(s.name || ' has already spun.');
  end if;
  select * into p from prizes where id = p_prize for update;
  if not found then return _err('That prize is gone.'); end if;
  if p.area <> s.area then return _err('That prize belongs to a different street.'); end if;
  if p.stock - (select count(*) from signups where event = s.event and (prize->>'id')::bigint = p.id) < 1 then
    return _err('That prize has run out.');
  end if;
  if p.value > 0 then
    -- one budget for the whole street, shared by every desk
    perform 1 from settings where key = 'budget_limit' for update;
    -- the budget and the caps belong to the event: a new event starts fresh
    select coalesce(sum((prize->>'value')::int), 0) into spent from signups where event = s.event and prize is not null;
    select coalesce((select value::int from settings where key = 'budget_limit'), 5000) into lim;
    if spent + p.value > lim then return _err('The prize budget is used up. Give a small prize instead.'); end if;
  end if;
  select * into ev from events where id = s.event;
  update signups
     set prize = jsonb_build_object('id', p.id, 'name', p.name, 'value', p.value, 'note', p.message),
         spun_at = now(),
         use_by = coalesce(ev.use_by, _today() + 7),
         valid_from = ev.valid_from,
         awarded_by = _me(),
         -- small prizes are handed over at the desk, so they are used straight away
         redeemed = (p.value = 0),
         redeemed_at = case when p.value = 0 then 'desk' else null end,
         redeemed_time = case when p.value = 0 then now() else null end
   where code = s.code;
  return jsonb_build_object('ok', true);
end $$;

create or replace function prize_update(p_id bigint, p_name text, p_value int, p_stock int, p_color text, p_order int, p_message text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare given int;
begin
  if not _can_manage((select area from prizes where id = p_id)) then return _err('Please log in with a staff account.'); end if;
  select count(*) into given from signups where event = _cur_event((select area from prizes where id = p_id)) and (prize->>'id')::bigint = p_id;
  if p_stock < given then return _err('That is fewer than have already been won (' || given || ').'); end if;
  if coalesce(p_color, '') !~ '^#[0-9A-Fa-f]{6}$' then return _err('Colours need to look like #560CC9.'); end if;
  if _clean(p_name, 60) = '' then return _err('Please add a name.'); end if;
  if given > 0 and p_value <> (select value from prizes where id = p_id) then return _err('Someone has already won this, so its value cannot change.'); end if;
  update prizes set name = _clean(p_name, 60), value = p_value, stock = p_stock, color = upper(p_color), sort_order = coalesce(p_order, sort_order),
         message = case when p_message is null then message else left(btrim(p_message), 300) end
   where id = p_id;
  -- coupons already given show the new note too
  if p_message is not null then
    update signups set prize = prize || jsonb_build_object('note', left(btrim(p_message), 300)) where (prize->>'id')::bigint = p_id;
  end if;
  return jsonb_build_object('ok', true);
end $$;

create or replace function remove_prize(p_id bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not _can_manage((select area from prizes where id = p_id)) then return _err('Please log in with a staff account.'); end if;
  if exists (select 1 from signups where event = _cur_event((select area from prizes where id = p_id)) and (prize->>'id')::bigint = p_id) then
    return _err('Someone already won this, so it cannot be removed.');
  end if;
  delete from prizes where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

create or replace function event_create(p_area text, p_name text, p_starts date, p_use_by date, p_valid_from date default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare last_start date; new_id bigint;
begin
  if not _can_manage(p_area) then return _err('Please log in with a staff account.'); end if;
  if not exists (select 1 from areas where id = p_area) then return _err('We can''t find that street.'); end if;
  if _clean(p_name, 80) = '' then return _err('Please add an event name.'); end if;
  if p_starts is null or p_use_by is null then return _err('Please add the event date and the last day coupons work.'); end if;
  if p_use_by < p_starts then return _err('The last day has to be after the event.'); end if;
  if p_valid_from is not null and (p_valid_from < p_starts or p_valid_from > p_use_by) then
    return _err('The first day coupons work has to be between the event date and the last day.');
  end if;
  select max(starts_on) into last_start from events where area = p_area;
  if last_start is not null and p_starts < last_start then
    return _err('The new event has to be on or after the last one (' || _day(last_start) || ').');
  end if;
  insert into events (area, name, starts_on, use_by, valid_from)
  values (p_area, _clean(p_name, 80), p_starts, p_use_by, p_valid_from) returning id into new_id;
  return jsonb_build_object('ok', true, 'id', new_id);
end $$;

grant execute on function event_create(text,text,date,date,date) to authenticated;


-- ---------- Start the Carols ----------
insert into events (area, name, starts_on, use_by, valid_from)
select 'croydon', 'Maroondah Carols', date '2026-12-05', date '2027-01-31', null
where exists (select 1 from areas where id = 'croydon')
  and not exists (select 1 from events where area = 'croydon' and name = 'Maroondah Carols');

-- The old "check back on 13 November" message is out of date. Edit this any time in Admin > Key details.
update areas
set brand = brand || jsonb_build_object('shopsNote', 'Shops are signing up now. Check back soon to see participating stores.')
where id = 'croydon' and (brand->>'shopsNote') like '%13 November%';
