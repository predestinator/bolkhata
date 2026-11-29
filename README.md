# BolKhata (बोलखाता)

BolKhata is a credit (udhaar) book for kirana and other small shops that you run by talking to it.
Open it, tap the mic and say "रमेश भाऊ, दो किलो चावल, एक सौ बीस, उधार में लिख दो". The app shows the entry, reads it back, and saves it when you say "हाँ".

It understands Hindi, Marathi, English and mixes of them. Buttons and text are large, every customer gets a number from 1 to 999, it works offline, and it starts without any API key.

Built for the Scaler × Wispr Flow "India Runs on Voice" hackathon, Round 2 (Livelihoods and small business).

Demo video (90 s): https://youtu.be/Vj486OwXN8o · Live app: https://predestinator.github.io/bolkhata/ · Code: https://github.com/predestinator/bolkhata

| Dashboard | Voice entry | Saved, ledger | New customer by voice | Week | Month | Reminder |
|---|---|---|---|---|---|---|
| ![](docs/screenshots/01-dashboard.png) | ![](docs/screenshots/02-voice-entry.png) | ![](docs/screenshots/03-saved-ledger.png) | ![](docs/screenshots/05-register-voice.png) | ![](docs/screenshots/07-calendar-week.png) | ![](docs/screenshots/08-calendar-month.png) | ![](docs/screenshots/09-reminder.png) |

## Quick start

```bash
git clone https://github.com/predestinator/bolkhata && cd bolkhata
docker compose up            # http://localhost:8080
```

You don't need a `.env` file. The app opens on the dashboard with demo data (7 customers, 28 entries). Without Docker:

```bash
node server.js               # Node 18+, no dependencies, http://localhost:8080
```

Use Chrome on Android or desktop, tap the mic and allow microphone access. Speech needs a secure origin; `localhost` and HTTPS both qualify.
If there's no mic, type into the search bar. Typed sentences go through the same parser as speech.

## What you can say

| You say | What happens |
|---|---|
| "रमेश को 2 किलो चावल 120 उधार", "Ramesh bhau, do kilo chawal, ek sau bees, udhaar mein likh do" | Shows an entry card with customer, items, amount and credit, then asks "सही है?" |
| "हाँ", "हो", "yes" / "नहीं", "नाही", "cancel" | Saves or cancels the card |
| "इमरान ने 500 जमा किए", "रमेशने तीनशे रुपये भरले", "Imran paid 500" | Records a payment |
| "नया ग्राहक सुरेश पवार फोन 98765 43210", "new customer Anita" | Adds the customer with the next free number |
| "7 नंबर को 200 उधार", "42 ko 200 udhaar", "तीन को दो सौ उधार" | Entry for a customer number |
| "7 नंबर का कितना बाकी", "customer 7 balance", "सुनीता ताईंचे किती बाकी आहे?" | Opens the ledger and says the balance |
| "रमेश का खाता खोलो", "7" | Opens that customer |
| "रमेश को याद दिलाओ", "रमेशला आठवण करा" | Opens a reminder in the customer's language with a `upi://pay` link. WhatsApp, SMS and copy buttons only act when tapped |
| "आज का हिसाब", "इस हफ़्ते का हिसाब", "इस महीने का हिसाब" | Today's totals, the week view or the month view, with a spoken summary |
| "सबका कितना बाकी", "total baaki" | Total dues and the largest one |
| "अनडू", "पिछली एंट्री हटाओ", "मागची नोंद पुसा" | Removes the last entry or registration |
| "मोहन को 30 उधार" (a name it doesn't know) | Offers to add Mohan as a customer, then saves the entry |
| "सुनीता को दो किलो आटा उधार" (no amount) | Asks "कितने रुपये?" and accepts a bare "90" as the answer |

## Screens

The dashboard shows today's credit and payments, the total due, the biggest dues, recent entries and example commands you can tap.

The entry screen has a customer field that takes a name or number, a credit/payment switch, a large amount field with +10, +50, +100 and +500 buttons, and an item note. The app picks a category icon from the note; tap it to choose another.

The new customer screen shows the number the customer will get, with fields for name, phone and reminder language.

A customer's ledger has their number, balance, buttons for credit, payment, reminder and call, and entries grouped by day.

The calendar has a week view (credit and payment bars and category icons for each day) and a month grid (daily totals and coloured dots). Tap a day to list its entries.

Settings holds the shop name, UPI ID, speech engine, Wispr key, spoken replies, auto-listen, backup download and demo reset.

There are 22 categories, with Lucide icons bundled in the repo: ration, spices, dairy, eggs, oil, vegetables, fruit, snacks, tea and drinks, bakery,
household, personal care, medicine, recharge, electrical, hardware, stationery, paan and bidi, fuel and gas, farm (seeds, fertiliser, feed), cash, payment and other.
Matching works on item words in Latin and Devanagari script, such as atta/आटा/पीठ, doodh/दूध, dawai/दवाई/औषध, khad/खाद/खत and recharge/jio.

## Speech engines

| Engine | Key | Notes |
|---|---|---|
| Wispr Flow API | `WISPR_API_KEY` in `.env`, which the server uses so the key never reaches the browser, or a key pasted in Settings and kept in that browser | `POST https://platform-api.wisprflow.ai/api/v1/dash/api` with `Authorization: Bearer <key>` and body `{audio: base64 16 kHz WAV, language: ["hi"], context: {dictionary_context: [customer names]}}`, returns `{text}` ([docs](https://api-docs.wisprflow.ai/rest_api_transcribe)). Customer names go in as dictionary context so they are spelled right. |
| Browser speech | none | Web Speech API with `hi-IN`, `mr-IN` and `en-IN`. Used when no Wispr key is set, so the app always starts. Settings then shows "Wispr key not set". |

In Auto mode the app uses Wispr when it has a key and browser speech otherwise. Wispr only issues API keys to approved organisations (from platform.wisprflow.ai), and this repo contains none.

Replies are spoken with the browser's speech synthesis, in the language you used.

## Offline and data

The app installs as a PWA. After the first load it runs without a network.
Data is stored on the phone in `localStorage`, and Settings has a backup download (JSON).
There is no login and nothing is stored on a server. The bundled server serves the files and, if you set a key, forwards audio to Wispr.

## Tests

```bash
npm test                                             # 31 unit tests: parser, numbers, commands, customer numbers, categories, calendar, WAV encoding
npm i && CHROME=/usr/bin/google-chrome npm run e2e   # headless Chrome against the real app; starts its own server
```

The e2e test sends sentences to `window.bolkhata.hear()`, which is what the mic calls. It checks the dashboard with no key, a spoken entry confirmed with "हाँ",
search by number, a typed sentence, registration by voice (#8), entry and balance by number, quick registration of an unknown name, undo, "नहीं",
the follow-up for a missing amount, the week and month calendar, the reminder with its UPI and WhatsApp links, dues, Marathi, English, reload, offline reload, and that the page throws no errors.

## Deploy

- `docker compose up` builds from the Dockerfile (`node:22-alpine`, healthcheck at `/healthz`).
- `render.yaml` runs `node server.js` as a free Render web service. Set `WISPR_API_KEY` there if you have one.
- GitHub Pages serves the `main` branch root at https://predestinator.github.io/bolkhata/ with no build step. Pages has no server, so it uses browser speech or a Wispr key pasted in Settings. `deploy/github-pages-workflow.yml` is an Actions version that runs the tests before deploying.

## How it was built

Sahil dictated prompts and copy with Wispr Flow and built the code with an AI coding assistant. The app uses no paid service unless you add a Wispr key.

## Layout

```
index.html, styles.css, manifest.webmanifest, sw.js, icon.svg, icons/
server.js            static server, optional Wispr proxy (/api/config, /api/stt, /healthz)
src/app.js           UI, routing, mic, speech output, storage
src/commands.js      intents: entry, register, by number, open, remind, undo, periods, dues, help
src/parser.js        sentence -> {intent, customer, items, amount, type}   (numbers.js, lexicon.js, translit.js)
src/ledger.js        customers and numbers, seed data, balances, period totals, spoken replies, reminders, UPI
src/categories.js    category and icon matching      src/icons.js  bundled Lucide icons (ISC)
src/calendar.js      week and month grids            src/stt.js    Wispr and browser speech, WAV encoder
src/i18n.js          Hindi, Marathi and English labels
test/                unit tests and headless e2e     demo/  recorder for the demo video
```

MIT licence. Icons from [Lucide](https://lucide.dev) (ISC, see `LICENSE-lucide.txt`).
