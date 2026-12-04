-- Run this in a NEW query. It does not wipe anything.
-- Adds a "store" to every prize: the business the prize comes from. Staff see it on the prize desk (the prize buttons and the
-- staff sign-up panel). Customers never see it. You set it in Admin > Prizes.

alter table prizes add column if not exists store text not null default '';

drop function if exists add_prize(text,text,int,int,text,text);
drop function if exists prize_update(bigint,text,int,int,text,int,text);

create or replace function add_prize(p_area text, p_name text, p_value int, p_stock int, p_color text, p_message text default '', p_store text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not _can_manage(p_area) then return _err('Please log in with a staff account.'); end if;
  if _clean(p_name, 60) = '' then return _err('Please add a name.'); end if;
  if p_value is null or p_value < 0 or p_value > 10000 then return _err('Value must be $0 or more.'); end if;
  if p_stock is null or p_stock < 1 or p_stock > 100000 then return _err('How many? Use 1 or more.'); end if;
  if coalesce(p_color, '') !~ '^#[0-9A-Fa-f]{6}$' then p_color := '#560CC9'; end if;
  insert into prizes (area, name, value, stock, color, sort_order, message, store)
  values (p_area, _clean(p_name, 60), p_value, p_stock, upper(p_color), coalesce((select max(sort_order) from prizes where area = p_area), 0) + 1, left(btrim(coalesce(p_message, '')), 300), _clean(p_store, 80));
  return jsonb_build_object('ok', true);
end $$;

create or replace function prize_update(p_id bigint, p_name text, p_value int, p_stock int, p_color text, p_order int, p_message text default null, p_store text default null)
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
         message = case when p_message is null then message else left(btrim(p_message), 300) end,
         store = case when p_store is null then store else _clean(p_store, 80) end
   where id = p_id;
  -- coupons already given show the new note too
  if p_message is not null then
    update signups set prize = prize || jsonb_build_object('note', left(btrim(p_message), 300)) where (prize->>'id')::bigint = p_id;
  end if;
  return jsonb_build_object('ok', true);
end $$;

grant execute on function add_prize(text,text,int,int,text,text,text) to authenticated;
grant execute on function prize_update(bigint,text,int,int,text,int,text,text) to authenticated;
