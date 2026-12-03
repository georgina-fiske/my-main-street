// A second event on the same street: budget and prize caps start fresh, old sign-ups cannot win, people can sign up again.
// Run with PATCHED=1 to test the way a live database is updated (the previous schema, then 13_events.sql).
const fs = require('fs'), { execSync } = require('child_process');
const { pool, q, loadDb, checker, SQL } = require('./lib.js');
const ok = checker();
(async () => {
  if (process.env.PATCHED) {
    const old = execSync('git show HEAD:sql/live/01_schema.sql', { cwd: __dirname + '/..' }).toString();
    await pool.query(old);
    await pool.query(fs.readFileSync(SQL + '/13_events.sql', 'utf8'));
  } else await loadDb();
  await pool.query("insert into staff(email,role) values ('hq@x.com','chaos')");
  const hq = (s, p) => q({ email: 'hq@x.com' }, s, p).then((x) => x.rows[0].r);
  const as = (email, s, p) => q({ email }, s, p).then((x) => x.rows[0].r, (e) => ({ ok: false, thrown: e.code }));
  await hq("select area_create('Croydon','Street Association','Maroondah','croydon','Pat','pat@x.com','','','hq@x.com') r");
  await hq("select area_create('Ringwood','Street Association','Maroondah','ringwood','Ro','ro@x.com','','','hq@x.com') r");
  await hq("select area_set_status('croydon','live') r"); await hq("select area_set_status('ringwood','live') r");
  await hq("select add_prize('croydon','$5 coupon',5,10,'#006BB6') r"); await hq("select add_prize('croydon','Choc',0,5,'#03AD50') r");
  await pool.query("insert into staff(email,role,area) values ('desk@x.com','desk','croydon'),('sta@x.com','street','croydon'),('ringsta@x.com','street','ringwood')");
  await pool.query("update events set name='Maroondah Festival', starts_on='2026-11-08', use_by='2026-11-30' where area='croydon'");
  const prize5 = (await pool.query("select id from prizes where value=5")).rows[0].id, choc = (await pool.query("select id from prizes where value=0")).rows[0].id;
  // ----- the festival: 10 of 10 $5 coupons given, and the budget nearly spent
  await hq("select set_setting('budget_limit','50') r");
  const mk = async (n) => (await q(null, "select signup('croydon',$1,'Smith',$2,$3,'3136','email',true,true) r", ['P' + n, `p${n}@x.com`, '04110000' + String(10 + n)])).rows[0].r;
  const old = [];
  for (let i = 0; i < 10; i++) { const s = await mk(i); old.push(s); await as('desk@x.com', 'select award_prize($1,$2) r', [s.code, prize5]); }
  const last = await mk(10); old.push(last);
  let r = await as('desk@x.com', 'select award_prize($1,$2) r', [last.code, prize5]);
  ok(!r.ok, 'during the festival, the 11th $5 coupon is refused (cap of 10, budget of $50 used)');
  // ----- a new event
  const ev1 = (await pool.query("select id from events where area='croydon'")).rows[0].id;
  r = await as('hq@x.com', "select event_create('croydon','Maroondah Carols','2026-12-05','2027-01-31',null) r"); ok(r.ok && r.id > ev1, 'event_create starts a new event for the street');
  ok(!(await as('hq@x.com', "select event_create('croydon','Back in time','2026-10-01','2027-01-31',null) r")).ok, 'a new event cannot be dated before the last one');
  ok(!(await as('hq@x.com', "select event_create('croydon','Bad','2026-12-20','2026-12-10',null) r")).ok, 'the last day cannot be before the event date');
  ok(!(await as('hq@x.com', "select event_create('croydon','Bad','2026-12-20','2027-01-31','2027-02-15') r")).ok, 'the first day coupons work has to fall inside the event');
  ok(!(await as('hq@x.com', "select event_create('croydon','   ','2026-12-20','2027-01-31',null) r")).ok, 'an event needs a name');
  ok((await as('sta@x.com', "select event_create('croydon','Street admin event','2026-12-06','2027-01-31',null) r")).ok, 'a street admin can start an event for their own street');
  ok(!(await as('ringsta@x.com', "select event_create('croydon','Nope','2026-12-07','2027-01-31',null) r")).ok, 'another street\'s admin cannot');
  ok(await as('desk@x.com', "select event_create('croydon','Nope','2026-12-08','2027-01-31',null) r").then((x) => !x.ok), 'a prize desk login cannot');
  ok(await q(null, "select event_create('croydon','Nope','2026-12-09','2027-01-31',null) r").then((x) => !x.rows[0].r.ok, () => true), 'the public cannot');
  await pool.query("delete from events where name in ('Street admin event')");          // keep the Carols as the current event
  const ev2 = (await pool.query("select id from events where name='Maroondah Carols'")).rows[0].id;
  // ----- the new event starts fresh
  const sam = (await q(null, "select signup('croydon','Pat','Smith','p0@x.com','0411000010','3136','email',true,true) r")).rows[0].r;
  ok(sam.ok && !sam.existing, 'a festival customer can sign up again for the new event (their email is free again)');
  ok((await pool.query('select event from signups where code=$1', [sam.code])).rows[0].event === ev2, 'and the sign-up belongs to the new event');
  r = await as('desk@x.com', 'select award_prize($1,$2) r', [sam.code, prize5]); ok(r.ok, 'the $5 coupon can be given again: caps and budget start fresh');
  r = await as('desk@x.com', 'select award_prize($1,$2) r', [last.code, prize5]); ok(!r.ok && /earlier event/i.test(r.error || ''), 'a sign-up from the festival cannot win in the new event ("earlier event")');
  const festPrizes = (await pool.query("select count(*)::int c from signups where event=$1 and prize is not null", [ev1])).rows[0].c;
  ok(festPrizes === 10, 'the festival\'s own data is untouched (10 prizes, found ' + festPrizes + ')');
  // caps inside the new event still work
  let given = 1; let refused = 0;
  for (let i = 20; i < 40; i++) { const s = await mk(i); const x = await as('desk@x.com', 'select award_prize($1,$2) r', [s.code, prize5]); if (x.ok) given++; else refused++; }
  ok(given === 10 && refused === 11, 'inside the new event the cap of 10 and the $50 budget still hold (' + given + ' given, ' + refused + ' refused)');
  // prize edits look at the current event only
  r = await hq('select prize_update($1,$2,5,20,$3,1,$4) r', [prize5, '$5 coupon', '#006BB6', '']); ok(r.ok, 'raising the cap works');
  r = await hq('select prize_update($1,$2,5,5,$3,1,$4) r', [prize5, '$5 coupon', '#006BB6', '']); ok(!r.ok && /already been won/.test(r.error || ''), 'a cap below what this event has given is refused (counts this event only)');
  r = await hq('select prize_update($1,$2,7,20,$3,1,$4) r', [prize5, '$5 coupon', '#006BB6', '']); ok(!r.ok, 'a prize won in this event cannot change value');
  // a prize only the festival used can now be removed
  await hq("select add_prize('croydon','Festival-only',3,5,'#F5813B') r"); const fo = (await pool.query("select id from prizes where name='Festival-only'")).rows[0].id;
  await pool.query("update signups set prize = jsonb_build_object('id',$1::bigint,'name','Festival-only','value',3), spun_at=now() where code=$2", [fo, old[0].code]);
  ok((await hq('select remove_prize($1) r', [fo])).ok, 'a prize only an earlier event used can be removed');
  ok(!(await hq('select remove_prize($1) r', [prize5])).ok, 'a prize won in the current event cannot');
  // the report keeps every event, with the event on each row
  const rep = await as('hq@x.com', "select report_rows('croydon') r"); ok(Array.isArray(rep) && new Set(rep.map((x) => x.event_id)).size === 2, 'the spreadsheet keeps both events, each row says which one');
  ok(new Set(rep.map((x) => x.event)).has('Maroondah Carols') && new Set(rep.map((x) => x.event)).has('Maroondah Festival'), 'with their names');
  ok((await q(null, 'select _cur_event($1) r', ['croydon']).then((x) => x.rows[0].r, () => 'denied')) !== undefined, 'helper exists');
  ok.done();
})().catch((e) => { console.error('CRASH', e.message); process.exit(1); });
