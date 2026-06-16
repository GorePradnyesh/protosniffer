# Test App — Drawing Party

**Drawing Party** is the reference app for the protoSniffer library. It is a collaborative drawing
party game that exercises every library feature: discovery (room code + LAN URL), lobby/roster, a
host-authoritative replicated state, collaborative drawing over a reliable channel, live cursors
over a high-frequency unreliable channel, and a fair buzzer round.

The UI is **responsive**: on a desktop you get the full sidebar (room code, round controls,
roster) beside the canvas; on a **phone/narrow screen the layout collapses to just the canvas and
the BUZZ button** — the canvas grows to fill the viewport so it never gets squeezed into a sliver.

Use it to validate the library end-to-end across browser tabs on one machine and across real
devices on the same WiFi.

- App UI: [`apps/drawing-party/src/main.ts`](apps/drawing-party/src/main.ts) · [`index.html`](apps/drawing-party/index.html)
- App host runner (Node): [`apps/drawing-party/server.ts`](apps/drawing-party/server.ts)
- Shared config (game id + channels): [`apps/drawing-party/src/shared.ts`](apps/drawing-party/src/shared.ts)

---

## Prerequisites

- **Node 21+** (developed on Node 24 — it provides a global `WebSocket`). Check with `node -v`.
- Install dependencies once from the repo root:

  ```bash
  npm install
  ```

---

## Launch modes

### 1. One-machine demo (recommended)

Builds the client and serves it **and** the WebSocket host on a single port (`:8080`).

```bash
npm run host
```

You'll see:

```
  protoSniffer host "drawing-party" is ready
  ────────────────────────────────────────────
  Room code : 4ANR
  Local     : http://localhost:8080
  LAN       : http://10.0.0.61:8080   <- open on phones on the same WiFi
  WS path   : /ws
```

Then **open `http://localhost:8080` in two or more browser tabs/windows**. Each tab is an
independent player. Draw in one, watch it appear in the others; start a buzzer round and race.

> `npm run host` = `npm run build:app` + start the host. If you change app source, re-run it (or
> use dev mode below for hot-reload).

### 2. Dev mode with hot-reload (for iterating on the UI)

Two terminals:

```bash
# Terminal 1 — the host (WebSocket + /info on :8080)
npm run dev:host

# Terminal 2 — Vite dev server with HMR on :5173
npm run dev:app
```

Open **http://localhost:5173**. The Vite dev server proxies `/ws` and `/info` to the host on
`:8080`, so the app always talks to a same-origin endpoint. Edit
[`main.ts`](apps/drawing-party/src/main.ts) / [`style.css`](apps/drawing-party/src/style.css) and
the page hot-reloads.

> `dev:host` serves whatever is in `apps/drawing-party/dist`, but in dev mode the UI is served by
> Vite — you only need the host for its WebSocket + `/info`.

### 3. Build only

```bash
npm run build:app          # outputs apps/drawing-party/dist
```

### Options

- **Change the port:** `PORT=9000 npm run host` (then use `:9000`).
- **Stop a running host:** `Ctrl-C`, or if backgrounded: `pkill -f 'apps/drawing-party/server.ts'`.

---

## Joining from phones / other devices (same WiFi)

1. Start the host (`npm run host`) on a laptop/desktop.
2. On the phone, open the **LAN URL** shown in the console (e.g. `http://10.0.0.61:8080`). Typing
   it once is enough; subsequent players can share the same URL.
3. The phone joins as another player — on a phone it shows just the **canvas + BUZZ button**.

Notes:

- All devices must be on the **same WiFi/subnet**, and the host machine's **firewall** must allow
  inbound connections on the port (8080 by default). On macOS you may get a one-time "allow
  incoming connections" prompt.
- Plain `http://` over the LAN is fine — joining is by URL/room code, so no camera or HTTPS is
  required.

---

## Using the app (what each control does)

> **Layout:** the table below lists the full desktop UI. On a **phone/narrow viewport** only the
> **canvas** and the **BUZZ** button are shown — phones are "controllers" that draw and buzz; the
> room code, roster, and round controls live on the desktop/host screen.

| UI element | Library feature it drives |
|---|---|
| **Room code** (lobby) | Discovery — fetched from `/info`; share the LAN URL to join. |
| **Name** field | Player identity (sent at join; stored in `localStorage`). |
| **Ready** checkbox | Roster ready-state (`client.setReady`), broadcast to all. |
| **Players** list | Live roster (`roster` events) with per-player color. |
| **Draw on the canvas** | Strokes → `reliable-ordered` channel (everyone's canvas matches). |
| Moving the pointer | Position → `unreliable-sequenced` channel → others' live cursors. |
| **New round** | Asks the host to open a fair buzzer round (50 ms fairness window). Enables everyone's BUZZ button. |
| **BUZZ** | `client.buzz()` — stamped with synced source time. Only counts while the round is **open**: it's disabled until New round, and a buzz after the round resolves is ignored by the host. |
| **Buzz-order panel** | Overlay on the canvas (visible on desktop **and** phones) — the host's fair ranking of everyone who buzzed: winner 🏆 + each player's offset in ms. |
| **Clear canvas** | Broadcasts a control event; every client clears. |
| Header `offset/rtt` | Live clock-sync stats. |

### Reading the clock display

The header shows e.g. `offset 206936ms · rtt 0.2ms`. The **large offset is expected** — the host
(Node) and client (browser) measure time from different process origins, so the raw difference is
tens/hundreds of seconds. Clock sync recovers it; what matters is the **small, stable RTT** and
that buzzer ordering reflects who actually pressed first.

### Known v1 behaviors (by design)

- **Late joiners** receive the current replicated state (phase, prompt) but **not** past strokes —
  strokes are events, not stored state, so the canvas starts blank for them. (Canvas snapshotting
  is a future enhancement.)
- **Resizing the window / rotating the phone clears the local canvas** (the canvas is re-backed at
  the new size — device-pixel-ratio aware — and not replayed).
- **Renaming after joining** updates only your local label/`localStorage`; the host roster keeps
  the name you joined with.

---

## Driving it programmatically (no manual clicking)

These live in [`e2e/`](e2e) and don't need a separately-running host (they boot one in-process):

```bash
# Full WebSocket loop on one machine: 2 clients connect, clock-sync,
# exchange a reliable stroke, run a fair buzzer round.
npx tsx e2e/smoke.ts

# Confirms the host serves the built client + /info endpoint.
npx tsx e2e/http-check.ts

# Two desktop + one mobile headless-Chromium player through the whole UI (incl. the
# responsive mobile layout); writes screenshots to e2e/shots/.
# One-time: npx playwright install chromium   (host must be running, e.g. `npm run host`)
node e2e/visual.mjs
```

See [TestingScenarios.md](TestingScenarios.md) for exactly what each one asserts.

---

## Troubleshooting

| Symptom | Fix |
|---|---|
| `EADDRINUSE :8080` | A host is already running. Stop it (`pkill -f 'apps/drawing-party/server.ts'`) or use `PORT=9000 npm run host`. |
| Page says *"client not built"* | Run `npm run build:app` (or use `npm run host`, which builds first). |
| Dev page loads but never connects | The host isn't running — start `npm run dev:host` in another terminal (the Vite proxy needs `:8080`). |
| Phone can't reach the LAN URL | Same WiFi? Host firewall allowing the port? Try the exact `http://<ip>:<port>` from the console. |
| `node e2e/visual.mjs` can't launch a browser | Run `npx playwright install chromium` once. |
| Cursor disappears | Cursors expire after ~4 s of no movement — move the pointer again. |
