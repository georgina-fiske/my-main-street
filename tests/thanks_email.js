// The 10pm thank-you email: the SQL file loads, and the function sends once, only when due, only to people who chose email and have not unsubscribed.
const fs = require('fs');
const { pool, loadDb, checker, SQL } = require('./lib.js');
const ok = checker();
const fn = require('../netlify/functions/send-broadcasts.js').handler;
(async () => {
  await loadDb(['03_croydon.sql']);
  let guard = ''; try { await pool.query(fs.readFileSync(SQL + '/16_thank_you_email.sql', 'utf8')); } catch (e) { guard = e.message; }
  ok(/14_maroondah_carols/.test(guard), '16 refuses to run before the Carols event exists');
  await pool.query(fs.readFileSync(SQL + '/14_maroondah_carols.sql', 'utf8'));
  await pool.query(fs.readFileSync(SQL + '/16_thank_you_email.sql', 'utf8'));
  await pool.query(fs.readFileSync(SQL + '/16_thank_you_email.sql', 'utf8'));
  const b = (await pool.query('select *, send_at at time zone \'UTC\' as utc from broadcasts')).rows;
  ok(b.length === 1 && b[0].send_at.toISOString() === '2026-12-05T11:00:00.000Z', 'one broadcast, 10pm Melbourne = 11:00 UTC, and running twice adds no second one');
  ok(b[0].groups.length === 4 && b[0].groups[3].length === 10 && b[0].groups[0].length === 6, 'all 18 businesses are in, in 4 paragraphs');
  ok(await pool.query('set role anon; select * from broadcasts').then(() => false, () => true), 'the public cannot read broadcasts');
  await pool.query('reset role');
  // fake Supabase + Resend in memory
  const row = b[0];
  const db = { broadcasts: [{ ...row, send_at: row.send_at.toISOString() }], log: [] };
  const people = [{ code: 'CMS-1', name: 'Ann', contact: 'email' }, { code: 'CMS-2', name: 'Bo', contact: 'email' }, { code: 'CMS-3', name: 'Cy', contact: 'email' }, { code: 'CMS-4', name: 'Di', contact: 'text' }];
  const priv = [{ code: 'CMS-1', email: 'ann@x.com', unsub: 'u1' }, { code: 'CMS-2', email: 'bo@x.com', unsub: 'u2' }, { code: 'CMS-4', email: '', mobile: '0411222333', unsub: 'u4' }];
  const texts = [];     // Cy unsubscribed / no email, so not in the optin list
  const mails = [];
  const fetchFn = async (url, o) => {
    const J = (x, s) => ({ ok: (s || 200) < 300, status: s || 200, json: async () => x, text: async () => JSON.stringify(x) });
    if (url.includes('/rest/v1/broadcasts?select')) return J(db.broadcasts.filter((x) => ['waiting', 'sending'].includes(x.status) && x.send_at <= decodeURIComponent(url.split('send_at=lte.')[1])));
    if (url.includes('/rest/v1/broadcasts?key')) { db.broadcasts[0].status = JSON.parse(o.body).status; return J({}); }
    if (url.includes('/rest/v1/areas')) return J([{ id: 'croydon', name: 'Croydon Main Street', brand: { place: 'Croydon Main Street', headline: 'CROYDON', palette: ['#006BB6', '#03AD50', '#F5813B', '#FFC20E'] }, email_name: 'Croydon Main Street', email_address: 'hello@my-mainstreet.com.au' }]);
    if (url.includes('/rest/v1/events')) return J([{ name: 'Maroondah Carols' }]);
    if (url.includes('/rest/v1/broadcast_log?select')) return J(db.log.filter((l) => l.ok));
    if (url.includes('/rest/v1/broadcast_log')) { JSON.parse(o.body).forEach((l) => { db.log = db.log.filter((x) => x.code !== l.code).concat([l]); }); return J({}); }
    if (url.includes('/rest/v1/signups')) return J(people);
    if (url.includes('/rest/v1/signup_private')) { ok(/optin=eq.true/.test(url), 'it skips people who unsubscribed'); return J(priv); }
    if (url.includes('api.resend.com/emails/batch')) { mails.push(...JSON.parse(o.body)); return J({ data: [] }); }
    if (url.includes('clicksend')) { texts.push(JSON.parse(o.body).messages[0]); return J({ data: { messages: [{ status: 'SUCCESS' }] } }); }
    throw new Error('unexpected ' + url);
  };
  const env = { SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'k', SMS_PROVIDER: 'clicksend', SMS_API_KEY: 's', RESEND_API_KEY: 'r' };
  await fn({}, null, { fetch: fetchFn, env, now: '2026-12-05T10:59:00.000Z' });
  ok(mails.length === 0, 'at 9:59pm nothing is sent');
  await fn({}, null, { fetch: fetchFn, env, now: '2026-12-05T11:00:30.000Z' });
  ok(mails.length === 2 && texts.length === 1 && db.broadcasts[0].status === 'sent', 'at 10pm it emails the 2 email people, texts the 1 text person, and marks it sent');
  ok(texts[0].to === '+61411222333' && /Scan, Spin & Win with Croydon Main Street/.test(texts[0].body) && /STOP/.test(texts[0].body), 'the text goes to the right mobile and says thanks with a STOP line (' + texts[0].body.length + ' characters)');
  const m = mails[0];
  ok(m.to[0] === 'ann@x.com' && m.subject === 'Thank you for choosing to Scan, Spin & Win with Croydon Main Street', 'right person, right subject');
  ok(/Hi Ann,/.test(m.html) && /Croydon Main Street<\/b>/.test(m.html) && /u\/u1/.test(m.html), 'greets them by name and has their own unsubscribe link');
  ok(['Amazed Nails and Head Spa', 'Ellie Beauty Bar', 'Glamor Nailz Bar', 'Luxe Retreat Spa Beauty &amp; Wellness', 'The Barber Master', 'Amore Nail Salon', 'Kofi Beans', 'RT Coffeeworks', 'Littorio&#39;s Café', 'Susies Stuff', 'Croydon Bakehouse', 'Camera House', 'Rangoon City Mart', 'Mastika', 'Croydon Newsagency', 'European Grocery Store', 'Finesse Creations', 'Hannah&#39;s Grocery Store'].every((n) => m.html.includes(n)), 'all 18 businesses are named');
  await fn({}, null, { fetch: fetchFn, env, now: '2026-12-05T11:10:00.000Z' });
  ok(mails.length === 2 && texts.length === 1, 'running again later sends nothing more');
  fs.writeFileSync(process.env.OUT || '/tmp/thanks.html', '<body style="max-width:560px;margin:20px auto;font-family:Arial">' + m.html);
  ok.done();
})().catch((e) => { console.error('CRASH', e.message); process.exit(1); });
