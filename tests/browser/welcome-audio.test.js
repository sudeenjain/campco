/* Spoken welcome: needs a static server on :8765 (python3 -m http.server 8765 in the project folder). Run: node tests/browser/welcome-audio.test.js */
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ executablePath: process.env.PW_CHROMIUM || '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
  const ctx = await b.newContext({ viewport: { width: 420, height: 800 }, locale: 'en-IN' });
  const p = await ctx.newPage();
  const errs = [], out = [];
  p.on('pageerror', e => errs.push('PAGEERR ' + e.message));
  p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errs.push('CONSOLE ' + m.text()); });
  const ok = (n, c, d) => out.push((c ? 'PASS ' : 'FAIL ') + n + (c ? '' : '  -> ' + d));
  await p.addInitScript(() => {            // record every play()/pause() on audio elements
    window.__plays = []; window.__pauses = [];
    const play = HTMLMediaElement.prototype.play, pause = HTMLMediaElement.prototype.pause;
    HTMLMediaElement.prototype.play = function () { window.__plays.push(this.src.split('/').pop()); return play.apply(this, arguments); };
    HTMLMediaElement.prototype.pause = function () { window.__pauses.push(this.src.split('/').pop()); return pause.apply(this, arguments); };
  });
  for (const f of ['welcome-en.mp3', 'welcome-kn.mp3']) {
    const r = await p.request.get('http://localhost:8765/audio/' + f);
    ok(f + ' is served as audio', r.ok() && /audio/.test(r.headers()['content-type'] || '') , r.status() + ' ' + r.headers()['content-type']);
  }
  await p.route('**/fonts.googleapis.com/**', r => r.abort());
  await p.route('**/cdnjs.cloudflare.com/**', r => r.abort());
  await p.goto('http://localhost:8765/index.html');
  await p.waitForFunction(() => window.CampcoBot && window.CampcoBot.engine, null, { timeout: 8000 });
  const plays = () => p.evaluate(() => window.__plays.slice());
  const pauses = () => p.evaluate(() => window.__pauses.slice());

  await p.click('#cc-launcher'); await p.waitForTimeout(800);
  ok('opening the chat plays the English welcome', (await plays()).includes('welcome-en.mp3'), JSON.stringify(await plays()));
  ok('welcome text + menu shown', /Welcome to Campco/.test(await p.innerText('#cc-msgs')) && (await p.$$('.cc-chips button')).length >= 6, 'no menu');

  await p.evaluate(() => { window.__plays.length = 0; window.__pauses.length = 0; });
  await p.click('[data-a="lang"]'); await p.waitForTimeout(900);
  ok('switching to Kannada plays the Kannada welcome', (await plays()).includes('welcome-kn.mp3'), JSON.stringify(await plays()));
  ok('switching language stops the previous audio first', (await pauses()).length >= 1, JSON.stringify(await pauses()));
  ok('Kannada menu is shown after the switch', /ನಮಸ್ಕಾರ/.test(await p.innerText('#cc-msgs')) && /ಚಾಕೊಲೇಟ್/.test(await p.innerText('#cc-msgs')), (await p.innerText('#cc-msgs')).slice(0, 120));
  ok('only one conversation after switch (chat was restarted)', (await p.$$('#cc-msgs .cc-bot')).length <= 2, String((await p.$$('#cc-msgs .cc-bot')).length));

  await p.click('[data-a="lang"]'); await p.waitForTimeout(900);
  ok('switching back gives the English menu', /Welcome to Campco/.test(await p.innerText('#cc-msgs')) && /farmer/i.test(await p.innerText('#cc-msgs')), (await p.innerText('#cc-msgs')).slice(0, 120));
  ok('and plays the English welcome again', (await plays()).filter(x => x === 'welcome-en.mp3').length >= 1, JSON.stringify(await plays()));

  /* pressing any button while the welcome plays must stop it */
  await p.evaluate(() => { window.__pauses.length = 0; });
  const chip = (await p.$$('.cc-chips button'))[0];
  await chip.click(); await p.waitForTimeout(500);
  ok('clicking a button stops the welcome audio', (await pauses()).length >= 1, JSON.stringify(await pauses()));

  /* refresh button restarts with the welcome */
  await p.evaluate(() => { window.__plays.length = 0; });
  await p.click('[data-a="reset"]'); await p.waitForTimeout(600);
  const yes = await p.$('#cc-msgs .cc-chips button.cc-primary');       // "clear the chat?" confirmation appears when a conversation exists
  if (yes) { await yes.click(); await p.waitForTimeout(800); }
  ok('refresh restarts and plays the welcome', (await plays()).length >= 1, JSON.stringify(await plays()));

  /* missing recording: no crash, text still shown */
  const p2 = await ctx.newPage(); const e2 = [];
  p2.on('pageerror', e => e2.push(e.message));
  await p2.route('**/audio/*.mp3', r => r.abort());
  await p2.route('**/fonts.googleapis.com/**', r => r.abort());
  await p2.goto('http://localhost:8765/index.html');
  await p2.waitForFunction(() => window.CampcoBot && window.CampcoBot.engine, null, { timeout: 8000 });
  await p2.click('#cc-launcher'); await p2.waitForTimeout(900);
  ok('missing MP3: welcome text and menu still appear, no JS error', /Welcome to Campco/.test(await p2.innerText('#cc-msgs')) && e2.length === 0, e2.join(' | '));

  ok('no page/console errors', errs.length === 0, errs.join(' | '));
  console.log(out.join('\n')); await b.close();
  process.exit(out.some(l => l.startsWith('FAIL')) ? 1 : 0);
})();
