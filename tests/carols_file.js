// Run 14_maroondah_carols.sql on a database in the state the live one is in (previous schema + patches), then check the result.
const fs = require('fs'), { execSync } = require('child_process');
const { pool, q, SQL, checker } = require('./lib.js');
const ok = checker();
(async () => {
  await pool.query(execSync('git show HEAD:sql/live/01_schema.sql', { cwd: __dirname + '/..' }).toString());       // the live database's functions
  await pool.query(fs.readFileSync(SQL + '/03_croydon.sql', 'utf8'));                                                // Croydon, its shops, prizes and the festival
  await pool.query("update areas set status='live'; insert into staff(email,role) values ('hq@x.com','chaos')");
  await pool.query("update events set valid_from='2026-11-13' where area='croydon'");
  const prize = (await pool.query("select id from prizes where value=5")).rows[0].id;
  await pool.query("insert into staff(email,role,area) values ('desk@x.com','desk','croydon')");
  const su = (await q(null, "select signup('croydon','Fest','Smith','fest@x.com','0411000010','3136','email',true,true) r")).rows[0].r;
  await q({ email: 'desk@x.com' }, 'select award_prize($1,$2) r', [su.code, prize]);
  const sql = fs.readFileSync(SQL + '/14_maroondah_carols.sql', 'utf8');
  await pool.query(sql); await pool.query(sql);                                                                       // twice: it must be safe to repeat
  const evs = (await pool.query("select name, starts_on, use_by, valid_from from events where area='croydon' order by id")).rows;
  ok(evs.length === 2 && evs[1].name === 'Maroondah Carols' && evs[1].starts_on === '2026-12-05' && evs[1].use_by === '2027-01-31' && evs[1].valid_from === null, 'one Carols event, 5 Dec, until 31 Jan, working straight away (and not made twice)');
  ok(evs[0].name === 'Maroondah Festival', 'the festival event is untouched');
  ok((await pool.query("select count(*)::int c from signups where event=(select id from events where name='Maroondah Festival')")).rows[0].c === 1, 'the festival sign-up is still there');
  ok(/soon/.test((await pool.query("select brand->>'shopsNote' n from areas")).rows[0].n), 'the old "13 November" shop message is replaced');
  const nu = (await q(null, "select signup('croydon','Fest','Smith','fest@x.com','0411000010','3136','email',true,true) r")).rows[0].r;
  ok(nu.ok && !nu.existing && nu.code !== su.code, 'the same person can sign up again for the Carols');
  ok((await q({ email: 'desk@x.com' }, 'select award_prize($1,$2) r', [nu.code, prize])).rows[0].r.ok, 'and win a prize (budget and caps start fresh)');
  ok.done();
})().catch((e) => { console.error('CRASH', e.message); process.exit(1); });
