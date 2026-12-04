// Starting a second event from Admin, as a person would: Key details > Start a new event.
const fs = require('fs');
const { chromium } = require('playwright');
const { pool, q, startStatic, fakeSupabase, makeJwt, loadDb, checker, SUPABASE, SQL } = require('./lib.js');
const ok = checker();
const H = 'http://croydon.localhost:8099';
(async () => {
  await loadDb(['03_croydon.sql']);
  await pool.query(fs.readFileSync(SQL + '/02_first_staff.sql', 'utf8').replace('PUT-YOUR-EMAIL-HERE@example.com', 'hq@x.com'));
  await pool.query("update areas set status='live' where id='croydon'");
  await pool.query("insert into staff(email,role,area) values ('desk@x.com','desk','croydon')");
  const prize5 = (await pool.query("select id from prizes where value=5")).rows[0].id;
  const mk = async (n) => (await q(null, "select signup('croydon',$1,'Smith',$2,$3,'3136','email',true,true) r", ['Fest' + n, `fest${n}@x.com`, '04110000' + String(10 + n)])).rows[0].r;
  for (let i = 0; i < 3; i++) { const s = await mk(i); await q({ email: 'desk@x.com' }, 'select award_prize($1,$2) r', [s.code, prize5]); }
  const srv = await startStatic(8099), b = await chromium.launch(), errs = [];
  const dev = async () => { const c = await b.newContext({ viewport: { width: 1100, height: 1000 } }); await c.route(SUPABASE, fakeSupabase); await c.route(/fonts\./, (r) => r.abort()); const p = await c.newPage(); p.on('pageerror', (e) => errs.push(e.message)); p.on('dialog', (d) => d.accept()); return p; };
  const login = async (p, e) => { await p.goto(H + '/login#access_token=' + makeJwt(e) + '&refresh_token=r&expires_in=3600&token_type=bearer&type=magiclink'); await p.waitForTimeout(1300); };
  const T = (p) => p.locator('body').innerText();
  const A = await dev(); await login(A, 'hq@x.com');
  await A.goto(H + '/admin?tab=overview'); await A.waitForSelector('.mcards');
  ok(/3\s*\n?\s*Sign-ups/i.test(await T(A)), 'before: the festival has 3 sign-ups on the Overview');
  await A.goto(H + '/admin'); await A.waitForSelector('form[data-form=lnewevent]');
  ok(/Start a new event/.test(await T(A)) && !/Earlier events/.test(await T(A)), 'Key details has a "Start a new event" form (and no earlier events yet)');
  await A.click('form[data-form=lnewevent] button[type=submit]'); await A.waitForTimeout(300);
  ok(/Please add the event name/.test(await T(A)), 'an empty form asks for the name');
  await A.fill('#ne-name', 'Maroondah Carols'); await A.fill('#ne-date', '2026-12-05'); await A.fill('#ne-until', '2027-01-31');
  await A.click('form[data-form=lnewevent] button[type=submit]'); await A.waitForTimeout(1500);
  const evs = (await pool.query("select name, starts_on, use_by, valid_from from events where area='croydon' order by id")).rows;
  ok(evs.length === 2 && evs[1].name === 'Maroondah Carols' && evs[1].starts_on === '2026-12-05' && evs[1].use_by === '2027-01-31' && evs[1].valid_from === null, 'the new event is saved: Maroondah Carols, 5 Dec, coupons until 31 Jan, working straight away');
  await A.goto(H + '/admin'); await A.waitForSelector('#kd-name');
  ok((await A.inputValue('#kd-name')) === 'Maroondah Carols' && /Earlier events/.test(await T(A)) && /Maroondah Festival.*3 sign-ups/.test(await T(A)), 'Key details now shows the Carols, and lists the festival under "Earlier events" with its 3 sign-ups');
  await A.goto(H + '/admin?tab=overview'); await A.waitForSelector('.mcards');
  ok(/0\s*\n?\s*Sign-ups/i.test(await T(A)) && /\$0\s+of \$5,000/.test(await T(A)), 'the Overview starts at 0 sign-ups and $0 of the $5,000 budget');
  await A.goto(H + '/admin?tab=signups'); await A.waitForSelector('#su-q'); await A.waitForTimeout(1500);
  ok(/No sign-ups match/.test(await T(A)), 'the sign-ups table is empty for the new event');
  await A.check('#su-all'); await A.waitForTimeout(500);
  ok(/Fest0/.test(await T(A)), '"Include earlier events" brings the festival back');
  // a customer
  const C = await dev(); await C.goto(H); await C.waitForSelector('form[data-form=lsignup]');
  ok(!/Use coupons/.test(await T(C)), 'the sign-up page no longer talks about coupon dates (it is about joining the wheel)');
  await C.fill('[name=name]', 'Fest0'); await C.fill('[name=last]', 'Smith'); await C.fill('[name=postcode]', '3136'); await C.fill('[name=email]', 'fest0@x.com'); await C.fill('[name=mobile]', '0411000010'); await C.check('[name=terms]');
  await C.click('form[data-form=lsignup] button[type=submit]'); await C.waitForURL(/\/c\/CMS-\d{4}\?k=/);
  ok(true, 'a festival customer can sign up again with the same email and mobile');
  { const S = await dev(); await S.goto(H + '/shops'); await S.waitForSelector('.hero'); await S.waitForTimeout(500); ok(/Use coupons by 31 Jan/.test(await T(S)), 'the shops page says coupons work until 31 Jan'); }
  // the desk
  const D = await dev(); await login(D, 'desk@x.com'); await D.goto(H + '/desk'); await D.waitForSelector('#desk-in'); await D.waitForTimeout(800);
  ok(/\$0 of \$5,000 spent/.test(await T(D)), 'the desk budget starts at $0 of $5,000');
  const code = new URL(C.url()).pathname.split('/')[2];
  await D.fill('#desk-in', code.slice(-4)); await D.press('#desk-in', 'Enter'); await D.waitForSelector('.wheelbtn:not([disabled])');
  const left = await D.locator('.wheelbtn', { hasText: '$5 coupon' }).innerText(); ok(/360 left/.test(left), 'every prize has its full cap again (360 left)');
  await D.locator('.wheelbtn', { hasText: '$5 coupon' }).click(); await D.waitForTimeout(1500);
  ok(/\$5 of \$5,000 spent/.test(await T(D)), 'giving a prize counts against the new event only ($5 of $5,000)');
  ok(errs.length === 0, 'no page errors ' + errs.slice(0, 2).join('|'));
  await b.close(); srv.close();
  ok.done();
})().catch((e) => { console.error('CRASH', e.message); process.exit(1); });
