#!/bin/bash
# A throwaway local Postgres for the tests (port 5544). Safe to run again: it rebuilds from nothing.
PGBIN=/usr/lib/postgresql/16/bin
pkill -9 postgres 2>/dev/null; sleep 1
rm -rf /tmp/pgd && mkdir /tmp/pgd && chown postgres /tmp/pgd
su postgres -c "$PGBIN/initdb -D /tmp/pgd >/dev/null 2>&1 && $PGBIN/pg_ctl -D /tmp/pgd -o '-p 5544 -k /tmp' -l /tmp/pgd/log start >/dev/null"
sleep 2
psql -h /tmp -p 5544 -U postgres -qc "create role anon nologin; create role authenticated nologin;" postgres
psql -h /tmp -p 5544 -U postgres -q postgres -c "create schema auth; create function auth.jwt() returns jsonb language sql stable as \$\$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb \$\$; grant usage on schema auth to anon, authenticated; grant execute on function auth.jwt() to anon, authenticated;"
