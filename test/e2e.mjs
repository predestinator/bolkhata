// Headless end-to-end run of the real app in Chrome (no keys). Speech input is simulated with window.bolkhata.hear(),
// which calls the same handleText() the microphone calls. Starts its own server.
// Usage: CHROME=/usr/bin/google-chrome node test/e2e.mjs [--shots docs/screenshots]
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
const PORT = process.env.PORT || 8099;
const URL = process.env.URL || `http://localhost:${PORT}/`;
const shots = process.argv.includes('--shots') ? process.argv[process.argv.indexOf('--shots') + 1] : null;
const srv = process.env.URL ? null : spawn(process.execPath, ['server.js'], { env: { ...process.env, PORT: String(PORT), WISPR_API_KEY: '' }, stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 600));
const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'hi-IN' });
const page = await ctx.newPage();
const errors = []; page.on('pageerror', (e) => errors.push(e.message));
try {
  await page.goto(URL); await page.evaluate(() => localStorage.clear()); await page.reload(); await page.waitForSelector('#tDue');
  const shot = async (n) => { if (!shots) return; await page.waitForTimeout(350); await page.screenshot({ path: `${shots}/${n}.png` }); };
  const hear = async (t) => { await page.evaluate((x) => window.bolkhata.hear(x), t); await page.waitForTimeout(200); };
  const spoken = () => page.evaluate(() => window.__spoken.at(-1)?.text);
  const S = () => page.evaluate(() => window.bolkhata.state());
  const bal = (no) => page.evaluate((no) => { const s = window.bolkhata.state(); const c = s.customers.find((x) => x.no === no); return s.entries.filter((e) => e.customerId === c.id).reduce((a, e) => a + (e.type === 'credit' ? e.amount : -e.amount), 0); }, no);

  // 1. Opens straight into the dashboard, no key needed
  assert.match(await page.textContent('#engineChip'), /Wispr key सेट नहीं/);
  assert.equal(await page.locator('#topDues .row').count(), 4);
  await shot('01-dashboard');

  // 2. Spoken entry -> card -> "haan"
  const r0 = await bal(1);
  await hear('Ramesh bhau, do kilo chawal, ek sau bees, udhaar mein likh do');
  await page.waitForSelector('#entryForm');
  assert.equal(await page.inputValue('#eAmt'), '120'); assert.equal(await page.textContent('#eNo'), '1');
  assert.match(await page.inputValue('#eNote'), /2 kg चावल/); assert.match(await page.textContent('#eCatNm'), /राशन/);
  assert.match(await spoken(), /रमेश पाटील, ₹120 उधार। सही है\?/);
  await shot('02-voice-entry');
  await hear('haan'); await page.waitForSelector('#custHero');
  assert.equal(await bal(1), r0 + 120);
  assert.match(await spoken(), new RegExp(`उधार लिखा। अब बाकी ₹${r0 + 120}।`));
  await shot('03-saved-ledger');

  // 3. Search bar: by number, and a typed sentence through the same parser
  await page.fill('#q', '7'); await page.waitForSelector('#results .row');
  assert.match(await page.textContent('#results'), /लक्ष्मी नाईक/);
  await shot('04-search-number');
  await page.press('#q', 'Enter'); await page.waitForFunction(() => document.querySelector('#custHero .no')?.textContent === '7');
  await page.fill('#q', '3 ko 150 udhaar'); await page.press('#q', 'Enter'); await page.waitForSelector('#entryForm');
  assert.equal(await page.textContent('#eNo'), '3'); assert.equal(await page.inputValue('#eAmt'), '150');
  const r3 = await bal(3); await page.click('#okBtn'); await page.waitForSelector('#custHero'); assert.equal(await bal(3), r3 + 150);

  // 4. Register a new customer by voice -> gets number 8
  await hear('naya grahak Suresh Pawar phone 98765 43210'); await page.waitForSelector('#regForm');
  assert.equal(await page.textContent('#rNo'), '8'); assert.equal(await page.inputValue('#rName'), 'Suresh Pawar'); assert.equal(await page.inputValue('#rPhone'), '9876543210');
  await shot('05-register-voice');
  await hear('haan'); await page.waitForSelector('#custHero');
  assert.match(await spoken(), /Suresh Pawar को नंबर 8 मिला/);
  assert.equal((await S()).customers.find((c) => c.no === 8).phone, '9876543210');

  // 5. Entry and balance by number
  await hear('8 number ko 50 rupaye udhaar'); await page.waitForSelector('#entryForm'); assert.equal(await page.textContent('#eNo'), '8');
  await hear('haan'); await page.waitForSelector('#custHero'); assert.equal(await bal(8), 50);
  await hear('8 number ka kitna baaki'); assert.match(await spoken(), /Suresh Pawar का ₹50 बाकी है/);
  await shot('06-balance-by-number');

  // 6. Unknown name -> quick registration inside the entry; then undo removes both
  await hear('Mohan ko 30 udhaar'); await page.waitForSelector('#entryForm');
  assert.equal(await page.textContent('#eNo'), '9'); assert.match(await page.textContent('#eCustHint'), /नया ग्राहक बनेगा/);
  assert.match(await spoken(), /नया ग्राहक, नंबर 9/);
  await hear('haan'); await page.waitForSelector('#custHero');
  assert.equal((await S()).customers.length, 9);
  await hear('undo'); assert.equal((await S()).customers.length, 8); assert.match(await spoken(), /पिछली एंट्री हटा दी/);

  // 7. Cancel with "nahi"
  const n0 = (await S()).entries.length;
  await hear('Imran ne paanch sau jama kiye'); await page.waitForSelector('#entryForm');
  assert.equal(await page.getAttribute('.typeseg [data-type=payment]', 'aria-pressed'), 'true');
  await hear('nahi'); await page.waitForSelector('#tDue'); assert.equal((await S()).entries.length, n0);

  // 8. Missing amount -> app asks, bare answer fills it
  await hear('Sunita tai ko do kilo atta udhaar'); await page.waitForSelector('#entryForm'); assert.match(await spoken(), /कितने रुपये/);
  await hear('90'); assert.equal(await page.inputValue('#eAmt'), '90'); await hear('haan'); await page.waitForSelector('#custHero');

  // 9. Calendar: week and month by voice, tap a day
  await hear('is hafte ka hisaab'); await page.waitForSelector('#calWeek'); assert.match(await spoken(), /इस हफ़्ते ₹[\d,]+ उधार गया/);
  assert.equal(await page.locator('#calWeek .wrow').count(), 7); await page.waitForSelector('#dayList .row');
  await shot('07-calendar-week');
  await hear('is mahine ka hisaab'); await page.waitForSelector('#calMonth'); assert.equal(await page.locator('#calMonth .day').count(), 42);
  await page.locator('#calMonth .day.today').click(); await page.waitForSelector('#dayList .row');
  await shot('08-calendar-month');

  // 10. Reminder by voice: message + UPI link, nothing is sent automatically
  await hear('Ramesh ko yaad dilao'); await page.waitForSelector('#remText');
  assert.match(await page.textContent('#remText'), /नमस्कार रमेश पाटील/);
  assert.match(await page.textContent('#upiLink'), new RegExp(`^upi://pay\\?pa=shreeganesh%40upi&pn=Shree%20Ganesh%20Kirana&am=${r0 + 120}\\.00`));
  assert.match(await page.getAttribute('#remWa', 'href'), /^https:\/\/wa\.me\/919800000001\?text=/);
  await shot('09-reminder');
  await page.click('[data-close]');

  // 11. Dues, Marathi, English
  await hear('sabka kitna baaki hai'); assert.match(await spoken(), /^कुल ₹[\d,]+ बाकी है, 8 ग्राहकों पर/);
  await hear('सुनीता ताईंचे किती बाकी आहे'); assert.match(await spoken(), /सुनीता जाधव यांचे ₹\d+ बाकी आहे/);
  await page.click('#langs [data-lang=en]'); assert.equal(await page.textContent('[data-go=home] span:last-child'), 'Home');
  await hear('How much does Meena owe'); assert.match(await spoken(), /Meena Deshmukh owes ₹\d+/);
  await page.click('#langs [data-lang=hi]');

  // 12. Persistence + offline (service worker)
  const count = (await S()).entries.length;
  await page.goto(URL); await page.waitForSelector('#tDue'); assert.equal((await S()).entries.length, count, 'survives reload');
  await page.evaluate(() => navigator.serviceWorker.ready); await page.waitForTimeout(500);
  await ctx.setOffline(true); await page.reload(); await page.waitForSelector('#tDue'); await page.goto(URL + '#/calendar'); await page.waitForSelector('#calMonth'); await ctx.setOffline(false);
  assert.deepEqual(errors, []);
  console.log('E2E OK: dashboard w/o key; voice entry+haan; search by number + typed sentence; voice registration (#8); entry+balance by number; unknown name -> quick register; undo; nahi; missing amount follow-up; week/month calendar + day list; reminder+UPI+WhatsApp link; dues; Marathi; English; reload; offline; 0 page errors');
} finally { await browser.close(); srv?.kill(); }
