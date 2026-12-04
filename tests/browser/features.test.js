/* Real-browser checks for the 10 requested improvements. Needs: npm i playwright, a static server on :8765, CHROMIUM_PATH (optional). */
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
  const out = [], errs = [];
  const ok = (n, c, d) => out.push((c ? 'PASS ' : 'FAIL ') + n + (c ? '' : '  -> ' + d));

  async function fresh(opts) {
    opts = opts || {};
    const ctx = await b.newContext({ viewport: { width: 1100, height: 800 }, userAgent: opts.ua });
    await ctx.addInitScript((o) => {
      window.__spoken = []; window.__cancel = 0; window.__opened = []; window.__audio = []; window.__voices = o.voices || [];
      const q = [];
      const ss = { speaking: false, getVoices() { return window.__voices; }, speak(u) { q.push(u); window.__spoken.push(u.text); }, cancel() { window.__cancel++; q.splice(0).forEach(u => u.onerror && u.onerror({ error: 'interrupted' })); }, addEventListener() {} };
      Object.defineProperty(window, 'speechSynthesis', { value: ss, configurable: true });
      window.SpeechSynthesisUtterance = function (t) { this.text = t; };
      window.open = (u) => { window.__opened.push(u); return {}; };
      window.Audio = function (src) { window.__audio.push(src); this.play = () => Promise.resolve(); this.pause = () => {}; };
      window.SpeechRecognition = class { start() { const t = window.__mic || 'hello'; this.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: t }], { isFinal: true })] }); setTimeout(() => this.onend && this.onend(), 20); } stop() {} };
      try { if (o.lang) localStorage.setItem('cc-lang', o.lang); localStorage.setItem('cc-toured', o.toured === false ? '0' : '1'); } catch (e) {}
    }, opts);
    const p = await ctx.newPage();
    p.on('pageerror', e => errs.push('PAGEERR ' + e.message));
    for (const pat of ['**/campcocart.com/**', '**/campco.org/**', '**/fonts.googleapis.com/**', '**/cdnjs.cloudflare.com/**']) await p.route(pat, r => r.abort());
    await p.goto('http://localhost:8765/index.html');
    await p.waitForFunction(() => window.CampcoBot && window.CampcoBot.engine, null, { timeout: 8000 });
    return { ctx, p };
  }
  const lastBot = p => p.$$eval('.cc-bot:not(.cc-typing)', a => a.map(x => x.innerText)).then(a => a.pop());

  /* 1. mic: English speech in a Kannada interface still gets an English answer */
  {
    const { ctx, p } = await fresh({ lang: 'kn' });
    await p.click('#cc-launcher'); await p.waitForTimeout(1800);
    await p.evaluate(() => { window.__mic = 'I want to know about company'; });
    await p.click('#cc-mic'); await p.waitForTimeout(3500);
    const t = await lastBot(p);
    ok('1 English speech -> English answer about CAMPCO (not "no answer")', /farmer-led/.test(t) && !/ಕ್ಷಮಿಸಿ/.test(t), t.slice(0, 80));
    await ctx.close();
  }
  /* 2+3. no Kannada voice: help in English AND Kannada, nothing leads to the Play Store */
  {
    const { ctx, p } = await fresh({ lang: 'kn', ua: 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36' });
    await p.click('#cc-launcher'); await p.waitForTimeout(1800);
    await p.fill('#cc-input', 'ಅಡಿಕೆ ದರ ಎಷ್ಟು'); await p.press('#cc-input', 'Enter'); await p.waitForTimeout(4500);
    const listen = await p.$$('.cc-acts button:has-text("ಕೇಳಿ")'); await listen[listen.length - 1].click(); await p.waitForTimeout(500);
    const t = await lastBot(p);
    ok('2 voice help is shown in English and Kannada', /No Kannada voice is installed/.test(t) && /ಕನ್ನಡ ಧ್ವನಿ ಇಲ್ಲ/.test(t) && /Text-to-speech/.test(t), t.slice(0, 120));
    const html = await p.content(), src = await (await p.request.get('http://localhost:8765/chatbot.js')).text();
    ok('3 no Play Store link anywhere', !/play\.google\.com/.test(html + src), 'found');
    ok('3 settings button is a button (stays on the page)', (await p.$$('#cc-msgs .cc-links button')).length === 1 && (await p.$$('#cc-msgs a[href^="intent:"]')).length === 0, '');
    await ctx.close();
  }
  /* 4+5. language switch = fresh chat: welcome first, then the menu of that language */
  {
    const { ctx, p } = await fresh({ lang: 'kn' });
    await p.click('#cc-launcher'); await p.waitForTimeout(300);
    const earlyText = await p.innerText('#cc-msgs'), earlyMenu = await p.isVisible('.cc-opt >> nth=0');
    await p.waitForTimeout(2500);
    ok('5 welcome message first, menu buttons only after it', /\S/.test(earlyText) && !earlyMenu && await p.isVisible('.cc-opt >> nth=0'), 'text=' + earlyText.slice(0, 30) + ' menuEarly=' + earlyMenu);
    ok('4 Kannada interface: Kannada welcome + Kannada menu', /ನಮಸ್ಕಾರ/.test(await p.innerText('#cc-msgs')) && /ನಾನು ರೈತ/.test(await p.innerText('#cc-msgs')), await p.innerText('#cc-msgs'));
    await p.fill('#cc-input', 'cocoa'); await p.press('#cc-input', 'Enter'); await p.waitForTimeout(3500);
    await p.click('[data-a=lang]'); await p.waitForTimeout(3000);
    const txt = await p.innerText('#cc-msgs');
    ok('4 EN click restarts the chat in English (no leftover Kannada or old answers)', /Hello! Welcome to Campco/.test(txt) && /I'm a farmer/.test(txt) && !/[ಀ-೿]/.test(txt) && (await p.$$('.cc-user')).length === 0, txt.slice(0, 200));
    await p.click('[data-a=lang]'); await p.waitForTimeout(3000);
    ok('4 ಕನ್ನಡ click restarts the chat in Kannada', /ಕ್ಯಾಂಪ್ಕೊಗೆ ಸ್ವಾಗತ/.test(await p.innerText('#cc-msgs')) && /ನಾನು ರೈತ/.test(await p.innerText('#cc-msgs')), '');
    ok('4 placeholder follows language', /ಪ್ರಶ್ನೆ/.test(await p.getAttribute('#cc-input', 'placeholder')), '');
    await ctx.close();
  }
  /* 6. spoken welcome: device voice when there is one, recorded clip when there is not */
  {
    let c = await fresh({ lang: 'en', voices: [{ lang: 'en-IN', name: 'x' }] });
    await c.p.click('#cc-launcher'); await c.p.waitForTimeout(1500);
    ok('6 English welcome is spoken', (await c.p.evaluate(() => window.__spoken)).some(x => /Welcome to Campco/.test(x)), JSON.stringify(await c.p.evaluate(() => window.__spoken)));
    await c.ctx.close();
    c = await fresh({ lang: 'kn', voices: [{ lang: 'kn-IN', name: 'k' }] });
    await c.p.click('#cc-launcher'); await c.p.waitForTimeout(1500);
    ok('6 Kannada welcome is spoken with the Kannada voice', (await c.p.evaluate(() => window.__spoken)).some(x => /ಸ್ವಾಗತ/.test(x)), '');
    await c.ctx.close();
    c = await fresh({ lang: 'kn', voices: [] });
    await c.p.click('#cc-launcher'); await c.p.waitForTimeout(1500);
    ok('6 no Kannada voice -> audio/welcome-kn clip is used', (await c.p.evaluate(() => window.__audio)).some(x => /audio\/welcome-kn\.mp3$/.test(x)), JSON.stringify(await c.p.evaluate(() => window.__audio)));
    await c.p.click('[data-a=settings]'); await c.p.click('#cc-set label:has-text("ಧ್ವನಿ ಸ್ವಾಗತ") input'); await c.p.click('[data-a=reset]'); await c.p.waitForTimeout(1200);
    ok('6 spoken welcome can be switched off', (await c.p.evaluate(() => window.__audio)).length === 1, '');
    await c.ctx.close();
  }
  /* 7. guided tour */
  {
    const { ctx, p } = await fresh({ lang: 'en', toured: false });
    await p.click('#cc-launcher'); await p.waitForTimeout(2500);
    ok('7 tour offered on first visit', (await p.$$('.cc-chips button:has-text("Take a quick tour")')).length === 1, '');
    await p.click('.cc-chips button:has-text("Take a quick tour")'); await p.waitForTimeout(300);
    ok('7 tour opens with step 1', await p.isVisible('#cc-tip') && /1 \/ \d+/.test(await p.innerText('#cc-tip')), '');
    const seen = [];
    for (let i = 0; i < 12; i++) {
      seen.push((await p.innerText('#cc-tip b')));
      const done = await p.$('#cc-tip button:has-text("Got it")'); if (done) { await done.click(); break; }
      await p.click('#cc-tip button.cc-primary'); await p.waitForTimeout(120);
    }
    ok('7 tour walks through every control and ends', seen.length >= 9 && seen.includes('Language') && seen.includes('Settings') && seen.includes('Voice') && !(await p.isVisible('#cc-tour')), seen.join(','));
    await p.click('[data-a=settings]'); await p.click('#cc-set button:has-text("Guided tour")'); await p.waitForTimeout(200);
    ok('7 tour can be started again from Settings (settings closes)', await p.isVisible('#cc-tip') && !(await p.isVisible('#cc-set')), '');
    await p.keyboard.press('Escape'); ok('7 Esc closes the tour', !(await p.isVisible('#cc-tour')), '');
    await p.click('[data-a=lang]'); await p.waitForTimeout(2500); await p.click('[data-a=settings]'); await p.click('#cc-set button >> nth=-1'); await p.waitForTimeout(200);
    ok('7 tour text follows Kannada', /[ಀ-೿]/.test(await p.innerText('#cc-tip')), '');
    await ctx.close();
  }
  /* 8. settings closes on a press anywhere */
  {
    const { ctx, p } = await fresh({ lang: 'en' });
    await p.click('#cc-launcher'); await p.waitForTimeout(2200);
    const targets = ['#cc-msgs', '#cc-input', '#cc-title', 'body'];
    for (const tg of targets) {
      await p.click('[data-a=settings]'); const wasOpen = await p.isVisible('#cc-set');
      if (tg === 'body') await p.mouse.click(300, 300); else await p.click(tg, { position: { x: 20, y: 10 } });
      await p.waitForTimeout(150);
      ok('8 settings open then closes on press at ' + tg, wasOpen && !(await p.isVisible('#cc-set')), 'still open');
    }
    await p.click('[data-a=settings]'); await p.click('[data-a=menu]'); await p.waitForTimeout(300);
    ok('8 settings closes when another header button is used', !(await p.isVisible('#cc-set')), '');
    await p.click('[data-a=settings]'); await p.click('#cc-set label >> nth=0'); await p.waitForTimeout(100);
    ok('8 pressing inside settings keeps it open', await p.isVisible('#cc-set'), '');
    await p.click('[data-a=settings]'); ok('8 gear toggles it closed', !(await p.isVisible('#cc-set')), '');
    await ctx.close();
  }
  /* 9. callback under every reply -> multi-select topic -> WhatsApp to 8762862509 */
  {
    const { ctx, p } = await fresh({ lang: 'en' });
    await p.click('#cc-launcher'); await p.waitForTimeout(2200);
    await p.fill('#cc-input', 'what is campco'); await p.press('#cc-input', 'Enter'); await p.waitForTimeout(4200);
    ok('9 callback button under the reply', (await p.$$('.cc-acts .cc-cb')).length === 1, '');
    await p.fill('#cc-input', 'who is the md'); await p.press('#cc-input', 'Enter'); await p.waitForTimeout(4200);
    ok('9 ...and under the next reply too', (await p.$$('.cc-acts .cc-cb')).length === 2, '');
    await p.click('.cc-acts .cc-cb >> nth=-1'); await p.waitForTimeout(1500);
    await p.fill('#cc-input', 'Sudeen'); await p.press('#cc-input', 'Enter'); await p.waitForTimeout(1200);
    await p.fill('#cc-input', '9845012345'); await p.press('#cc-input', 'Enter'); await p.waitForTimeout(1500);
    const q3 = await lastBot(p);
    ok('9 step (3/4) What is it about?', /\(3\/4\) What is it about\?/.test(q3), q3);
    const labels = await p.$$eval('.cc-chips button', a => a.map(x => x.innerText));
    ok('9 options: Arecanut Cocoa Membership Chocolates Other Done Cancel', ['Arecanut', 'Cocoa', 'Membership', 'Chocolates', 'Other', 'Done', 'Cancel'].every(x => labels.includes(x)), labels.join('|'));
    await p.click('.cc-chips button:has-text("Done")'); await p.waitForTimeout(300);
    ok('9 Done with nothing selected does not continue', /\(3\/4\)/.test(await lastBot(p)), await lastBot(p));
    await p.click('.cc-chips button:has-text("Cocoa")'); await p.click('.cc-chips button:has-text("Membership")'); await p.click('.cc-chips button:has-text("Other")');
    await p.click('.cc-chips button:has-text("Other")');   /* untick */
    ok('9 several can be ticked, ticks show', (await p.$$('.cc-chips button.cc-sel')).length === 2, '');
    await p.click('.cc-chips button:has-text("Done")'); await p.waitForTimeout(1500);
    ok('9 moves to step (4/4)', /\(4\/4\)/.test(await lastBot(p)), await lastBot(p));
    await p.click('.cc-chips button:has-text("Skip")'); await p.waitForTimeout(1500);
    const sum = await lastBot(p);
    ok('9 summary lists both topics', /Topic: Cocoa, Membership/.test(sum) && /Name: Sudeen/.test(sum), sum);
    ok('9 nothing opened before Send', (await p.evaluate(() => window.__opened)).length === 0, '');
    await p.click('.cc-chips button:has-text("Send on WhatsApp")'); await p.waitForTimeout(1500);
    const op = await p.evaluate(() => window.__opened);
    const msg = op[0] ? decodeURIComponent(op[0].split('text=')[1] || '') : '';
    ok('9 WhatsApp opens for 8762862509', op.length === 1 && /^https:\/\/wa\.me\/918762862509\?text=/.test(op[0]), JSON.stringify(op));
    ok('9 message has name, phone, topics, last question', /Sudeen/.test(msg) && /9845012345/.test(msg) && /Cocoa, Membership/.test(msg) && /who is the md/i.test(msg), msg);
    ok('9 "open again" fallback link', (await p.$$eval('.cc-hand a', a => a.map(x => x.href))).some(h => /wa\.me\/918762862509/.test(h)), '');
    await ctx.close();
  }
  /* 10. old reading never continues after a click */
  {
    const { ctx, p } = await fresh({ lang: 'en', voices: [{ lang: 'en-IN', name: 'x' }] });
    await p.click('#cc-launcher'); await p.waitForTimeout(2500);
    await p.fill('#cc-input', 'what is campco'); await p.press('#cc-input', 'Enter'); await p.waitForTimeout(4200);
    const listen = await p.$$('.cc-acts button:has-text("Listen")'); await listen[listen.length - 1].click(); await p.waitForTimeout(400);
    const before = await p.evaluate(() => ({ n: window.__spoken.length, c: window.__cancel }));
    await p.click('.cc-chips button >> nth=0'); await p.waitForTimeout(300);
    const after = await p.evaluate(() => ({ n: window.__spoken.length, c: window.__cancel }));
    ok('10 clicking a button cancels the reading at once', after.c > before.c, JSON.stringify([before, after]));
    await p.waitForTimeout(3500);
    const spoken = await p.evaluate((n) => window.__spoken.slice(n), before.n);
    ok('10 nothing from the old answer is spoken afterwards', !spoken.some(x => /farmer-led|Arecanut prices fell/.test(x)), JSON.stringify(spoken));
    /* auto-read: click while the new answer is still typing -> neither old nor half-typed answer is read */
    await p.click('[data-a=settings]'); await p.click('#cc-set label:has-text("Read replies aloud") input'); await p.keyboard.press('Escape');
    await p.mouse.click(300, 300);
    await p.fill('#cc-input', 'what is campco'); await p.press('#cc-input', 'Enter'); await p.waitForTimeout(1300);
    const c0 = await p.evaluate(() => window.__cancel), n0 = await p.evaluate(() => window.__spoken.length);
    await p.click('[data-a=menu]'); await p.waitForTimeout(200);
    ok('10 press during a reply being typed cancels speech and shows the reply fully', (await p.evaluate(() => window.__cancel)) > c0 && /farmer-led/.test(await p.innerText('#cc-msgs')), '');
    await p.waitForTimeout(4500);
    const sp2 = await p.evaluate((n) => window.__spoken.slice(n), n0);
    ok('10 the interrupted answer is never read out', sp2.filter(x => /farmer-led|Arecanut prices fell/.test(x)).length === 0, JSON.stringify(sp2.slice(0, 2)));
    await ctx.close();
  }
  console.log(out.join('\n')); console.log(errs.length ? errs.join('\n') : 'No JS errors');
  await b.close(); process.exit(out.some(l => l.startsWith('FAIL')) || errs.length ? 1 : 0);
})().catch(e => { console.log('HARNESS ERROR', e); process.exit(2); });
