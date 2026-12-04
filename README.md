# Campco chatbot v4

## Folder layout (put everything in your site folder, keep the structure)
```
index.html            page (loads the 3 scripts + settings block)
chatbot-engine.js     answering logic (no screen code, unit-tested)
chatbot.js            chat window, voice, forms, product cards
sw.js                 offline support
data/                 ALL content - edit these, not the code
  kb.json             questions and answers (English)
  kn.json             Kannada answers + Kanglish keywords + UI text
  people.json         directors, presidents, MDs
  news.json  jobs.json  rates.json  products.json  forms.json  synonyms.json
  bundle.js           generated copy of all of the above (see step 3)
server/enquiry.php    receives enquiry forms and emails them
tests/                node tests/run.js
tools/                bundle.js, extract-data.js, original v3 file
```

## Everyday editing
1. Edit a file in `data/` (e.g. add a news item in `news.json`).
2. `node tests/run.js`  - checks the data is valid and nothing broke.
3. `node tools/bundle.js` - refreshes `data/bundle.js` (used if JSON cannot load, and on file://).
4. Upload. Bump `CACHE` in `sw.js` only when you change .js code.

## Go-live checklist
- [ ] **Rates**: fill `data/rates.json` daily. Bot hides numbers older than `maxAgeHours`.
- [ ] **Forms**: upload `server/enquiry.php`, edit its 3 settings (to, from, allowed origins), then set `formUrl` in index.html. Until then forms show "NOT sent" and offer Call/WhatsApp/Email - they never pretend.
- [ ] **WhatsApp**: set `whatsapp: '91XXXXXXXXXX'` in index.html to show WhatsApp buttons.
- [ ] **Kannada review**: have a native speaker read `data/kn.json` (I wrote it; farm terms especially).
- [ ] **Live products**: needs `campcocart.com/products.json` to allow cross-site requests. If it does not, the bot shows the saved list in `products.json` (it says so on screen). Fix with a tiny proxy or set `productsUrl`.
- [ ] **Voice**: Chrome/Edge/Safari voice input needs internet. Kannada read-aloud needs a Kannada voice installed on the device (Android has one; many desktops do not - bot says so).
- [ ] Serve over **https** (service worker, mic and clipboard need it).

## Tests
- `node tests/run.js` - 172 engine checks (answers, Kannada spellings, context, rates freshness, robustness).
- When someone reports a bad answer: add the exact question + expected topic to `tests/cases.json`, fix the keyword/synonym in `data/`, rerun.
- `tests/browser/*.test.js` - real-browser checks (need `npm i playwright`; edit the chromium path at the top).

## "Ask me" guides (tap-to-answer questions)
The bot can ask a question and show tappable options instead of waiting for typing (welcome screen: "I'm a farmer / buyer / business..."; vague "rate" asks "Which crop?"; failed answers offer "Help me choose").
- Edit them in `data/forms.json` -> `guides`. Each node = a question (`q`, English + Kannada) and `opts`.
- An option's `to` is: `#guide:<node>` (next question), `#<kb id>` (an answer), `#form:<id>` (a form), `#products-live`, or plain text (asked like a typed question, e.g. `areca price`).
- `back` on a node adds a "Back" button. `node tests/run.js` checks every option leads to a real answer, form or question.
- Kannada text in guides was machine-written: please have a native speaker review it with `kn.json`.

## Spoken welcome (audio/)
The welcome message is spoken automatically whenever a new chat starts (opening the chat, the refresh button, switching language).
It plays `audio/welcome-kn.mp3` (Kannada) or `audio/welcome-en.mp3` (English). To change the voice, replace those two files with new MP3s
of the same name (no code change). The welcome is ONLY ever the mp3 (never text-to-speech); if a file is missing it stays silent.
Browsers block sound until the visitor has tapped something, so the welcome is heard once the chat has been opened by a tap.
Any button press, a new question or the microphone stops audio that is still playing.

## Kannada voice help
When a Kannada answer is shown and the device has no Kannada voice, the bot shows the how-to message (kn.json key `vhDesktop` in chatbot.js) with two buttons: Continue (brings the topic menu back) and Download (opens the phone/PC voice settings where possible).

## Settings panel
Click the gear to open it, click the gear again or click anywhere outside it to close it.

## Recorded Kannada answers (audio/answers/)
Put `kn-<id>.mp3` files in `audio/answers/` (ids listed in `KN_AUDIO` in chatbot.js, scripts in kannada-audio-scripts.txt). In Kannada the Listen button plays the recording; answers without a recording use the neural TTS backend (`/api/tts`) with device voice fallback.

## Multilingual Neural TTS (`edge-tts`)
Replies without pre-recorded MP3s are spoken using Microsoft Edge neural voices (`kn-IN-SapnaNeural` / `kn-IN-GaganNeural` for Kannada and `en-IN-NeerjaNeural` / `en-IN-PrabhatNeural` for Indian English) via `server/tts_server.py`:
- Install dependencies: `pip install -r requirements.txt`
- Run locally: `python -m uvicorn server.tts_server:app --host 0.0.0.0 --port 8000`
- Open `http://localhost:8000/` in your browser.
- For Firebase Hosting, deploy `server/tts_server.py` (e.g. Google Cloud Run) and either add a `/api/tts` rewrite in `firebase.json` or set `ttsUrl` in `window.CampcoBotConfig` inside `index.html`.
