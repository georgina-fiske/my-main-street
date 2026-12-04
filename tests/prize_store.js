// A store on every prize: set in Admin > Prizes, shown to staff on the prize desk (buttons and staff sign-up panel), never to customers.
const fs = require('fs'), { execSync } = require('child_process');
const { chromium } = require('playwright');
const { pool, q, startStatic, fakeSupabase, makeJwt, loadDb, checker, SUPABASE, SQL } = require('./lib.js');
const ok = checker();
const H = 'http://croydon.localhost:8099';
(async () => {
  if (process.env.PATCHED) { await pool.query(execSync('git show HEAD:sql/live/01_schema.sql', { cwd: __dirname + '/..' }).toString()); await pool.query(fs.readFileSync(SQL + '/15_prize_store.sql', 'utf8')); await pool.query(fs.readFileSync(SQL + '/03_croydon.sql', 'utf8')); }
  else await loadDb(['03_croydon.sql']);
  await pool.query(fs.readFileSync(SQL + '/02_first_staff.sql', 'utf8').replace('PUT-YOUR-EMAIL-HERE@example.com', 'hq@x.com'));
  await pool.query("update areas set status='live' where id='croydon'; insert into staff(email,role,area) values ('desk@x.com','desk','croydon')");
  const hq = (s, p) => q({ email: 'hq@x.com' }, s, p).then((x) => x.rows[0].r);
  const prizes = (await pool.query("select id,name from prizes order by sort_order")).rows, byName = (n) => prizes.find((p) => p.name === n).id;
  // ---- the database
  ok((await pool.query("select count(*)::int c from prizes where store = ''")).rows[0].c === 5, 'existing prizes start with no store');
  ok((await hq("select add_prize('croydon','Camera',0,5,'#F5813B','Disposable camera','Croydon Camera House') r")).ok, 'a prize can be added with a store');
  ok((await hq("select add_prize('croydon','Old style',0,5,'#F5813B') r")).ok, 'and the older calls (no store) still work');
  ok((await hq("select prize_update($1,'$5 coupon',5,360,'#006BB6',3,null,'Zelena Cafe') r", [byName('$5 coupon')])).ok && (await pool.query("select store from prizes where id=$1", [byName('$5 coupon')])).rows[0].store === 'Zelena Cafe', 'a store can be set on an existing prize');
  await hq("select prize_update($1,'$5 coupon',5,360,'#006BB6',3) r", [byName('$5 coupon')]); ok((await pool.query("select store from prizes where id=$1", [byName('$5 coupon')])).rows[0].store === 'Zelena Cafe', 'saving without a store leaves it alone');
  ok(await q({ email: 'desk@x.com' }, "select prize_update($1,'x',5,360,'#006BB6',3,null,'Hack') r", [byName('$5 coupon')]).then((x) => !x.rows[0].r.ok, () => true), 'a desk login cannot change a prize\'s store');
  ok(await q(null, 'select count(*)::int c from prizes').then(() => false, () => true), 'the public cannot read prizes (so never the store)');
  const su = (await q(null, "select signup('croydon','Sam','Smith','sam@x.com','0411000001','3136','email',true,true) r")).rows[0].r;
  await q({ email: 'desk@x.com' }, 'select award_prize($1,$2) r', [su.code, byName('$5 coupon')]);
  const pass = (await q(null, 'select get_pass($1,$2) r', [su.code, su.token])).rows[0].r;
  ok(pass && !JSON.stringify(pass).includes('Zelena'), 'a customer\'s coupon never carries the store name');
  // ---- the screens
  const srv = await startStatic(8099), b = await chromium.launch(), errs = [];
  const dev = async () => { const c = await b.newContext({ viewport: { width: 1100, height: 1000 } }); await c.route(SUPABASE, fakeSupabase); await c.route(/fonts\./, (r) => r.abort()); const p = await c.newPage(); p.on('pageerror', (e) => errs.push(e.message)); return p; };
  const login = async (p, e) => { await p.goto(H + '/login#access_token=' + makeJwt(e) + '&refresh_token=r&expires_in=3600&token_type=bearer&type=magiclink'); await p.waitForTimeout(1300); };
  const A = await dev(); await login(A, 'hq@x.com'); await A.goto(H + '/admin?tab=prizes'); await A.waitForSelector('.prizecard');
  ok(await A.locator('input[name=store]').count() >= 6, 'Admin > Prizes has a "Store this prize comes from" box on every prize and on the add form');
  const choc = byName('Chocolate bar'); await A.fill(`#pz-${choc}-store`, 'Jason\'s Bakehouse'); await A.locator(`form[data-id="${choc}"] button[type=submit]`).click(); await A.waitForTimeout(900);
  ok((await pool.query('select store from prizes where id=$1', [choc])).rows[0].store === "Jason's Bakehouse", 'saving stores it');
  await A.fill('#np-name', 'Lollies'); await A.fill('#np-value', '0'); await A.fill('#np-stock', '10'); await A.fill('#np-store', 'Hannah Grocery'); await A.locator('form[data-form=laddprize] button[type=submit]').click(); await A.waitForTimeout(900);
  ok((await pool.query("select store from prizes where name='Lollies'")).rows[0].store === 'Hannah Grocery', 'a new prize is added with its store');
  const D = await dev(); await login(D, 'desk@x.com'); await D.goto(H + '/desk'); await D.waitForSelector('#desk-in'); await D.waitForTimeout(800);
  const su2 = (await q(null, "select signup('croydon','Bea','B','bea@x.com','0411000002','3136','email',true,true) r")).rows[0].r;
  await D.fill('#desk-in', su2.code.slice(-4)); await D.press('#desk-in', 'Enter'); await D.waitForSelector('.wheelbtn');
  const btn = await D.locator('.wheelbtn', { hasText: 'Chocolate bar' }).innerText();
  ok(/Chocolate bar\s+Jason's Bakehouse\s+150 left/.test(btn), 'the prize button shows the prize, its store and how many are left (' + btn.replace(/\n/g, ' | ') + ')');
  ok(/Lollies\s+Hannah Grocery/.test(await D.locator('.wheelbtn', { hasText: 'Lollies' }).innerText()), 'a new prize shows its store too');
  const bare = await D.locator('.wheelbtn', { hasText: 'Bubbles' }).innerText(); ok(!/\n\s*\n/.test(bare) && /Bubbles\s+120 left/.test(bare), 'a prize with no store looks as before');
  const panel = await D.locator('section[aria-label="Staff sign-up"]').innerText();
  ok(/Prizes and the store they come from/.test(panel) && /Chocolate bar: Jason's Bakehouse/.test(panel) && /Zelena Cafe/.test(panel) && /Bubbles: no store set/.test(panel), 'the staff sign-up panel lists every prize with its store');
  ok(errs.length === 0, 'no page errors ' + errs.slice(0, 2).join('|'));
  await b.close(); srv.close(); ok.done();
})().catch((e) => { console.error('CRASH', e.message); process.exit(1); });
