# The Telegram Dialer (plain-English guide)

This covers only the **phone/dialer slice** of the portal — not the rest of
the client portal (intake, disputes, etc.). This is the piece described as
"the current, real dialer" in `../PHONE_SYSTEM_OVERVIEW.md`.

## What this actually is

A web page (`telegram-dialer`) that opens inside Telegram as a "Mini App" —
so an approved agent can open it on their phone or computer, log in
automatically through Telegram (no separate password), and make real phone
calls straight from the browser using WebRTC (the same browser tech video
calls use) — no desktop app, no separate softphone install.

## The pieces, in the order things happen

1. **You open the dialer inside Telegram.** Telegram hands the page a
   signed bundle of "who you are" (`telegramAuth.ts` checks this is really
   from Telegram and really you, using your bot's secret token — nobody
   can fake this without that token).
2. **The page loads your SIP login.** It asks the portal's server for your
   WebRTC calling credentials, which are really the same per-agent login
   `equilance-asterisk`'s `agents.json` holds (your Telegram ID + a
   password) — so logging into the dialer *is* logging into Asterisk's
   WebRTC side, just without you ever seeing a password.
3. **You dial.** The page uses a library called `sip.js` to place the call
   over WebRTC, straight to Asterisk (see `equilance-asterisk`'s guide for
   what happens on that end — the `[from-webrtc]` part of its dialplan).
4. **While the call is live**, the page can show a live transcript
   (fetching a short-lived Deepgram login token from
   `api/telegram-dialer/deepgram-token`, the same idea as the desktop
   softphone's `TranscriptionManager`) and ask for AI coaching suggestions
   (`api/telegram-dialer/coach-suggest`, talking to the same Coach Agent
   described in `ivr-agents`'s guide).
5. **The lead list you see** comes from `api/telegram-dialer/leads` — this
   is its *own* list, stored in a real database (Postgres), separate from
   `equilance-asterisk`'s campaign leads list (see the "one open decision"
   note in the overview page about these being two different lists today).
6. **Managing SIP providers** (adding a new trunk, etc.) from this page
   goes through `api/telegram-dialer/trunks`, which is really just a
   messenger: it forwards the request to `equilance-asterisk`'s
   `local_api.py` (the only thing that can actually see `trunks.json` and
   tell Asterisk to reload) — so this page never touches that file
   directly, it just asks the backend to.

## File-by-file (within this slice only)

| File | What it is | Touch it? |
|---|---|---|
| `src/app/telegram-dialer/page.tsx` | The actual dialer screen — the keypad, call button, lead list, live transcript panel. | Yes, if you're comfortable with React/TypeScript. |
| `src/app/api/telegram-dialer/leads/route.ts` (+ `[id]/route.ts`) | Reads/writes this dialer's own lead list. | Rarely by hand. |
| `src/app/api/telegram-dialer/trunks/route.ts` | Forwards SIP-provider changes to `equilance-asterisk`'s `local_api.py`. | Rarely by hand. |
| `src/app/api/telegram-dialer/deepgram-token/route.ts` | Hands out a short-lived Deepgram login so the browser can stream audio for transcription without ever holding your real API key. | No need. |
| `src/app/api/telegram-dialer/coach-suggest/route.ts` | Asks the Coach Agent for a suggestion and passes it back to the page. | No need. |
| `src/lib/telegramAuth.ts` | Confirms a request really came from your Telegram bot and really is the logged-in agent. | No — security-sensitive, leave alone unless you know why. |
| `src/lib/dialerDb.ts` | Talks to the Postgres database for this dialer's lead list. | Only with care — this is real client data. |
| `migrations/001_dialer_leads.sql` | The database table definition for this dialer's leads. | Only when intentionally changing what a lead record stores. |

## Things that need extra care

- This page's lead list is **not** the same list `equilance-asterisk`'s
  campaign auto-dialer uses — adding someone here doesn't put them in a
  campaign, and vice versa.
- The Telegram-login check (`telegramAuth.ts`) is what keeps this page from
  being usable by a random person who finds the URL — don't weaken it to
  "make testing easier."
- Changing SIP providers from this page actually edits
  `equilance-asterisk/trunks.json` and reloads the real phone system —
  it's not a preview, it takes effect immediately.
