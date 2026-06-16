# protoSniffer

A cross-platform library for **real-time multiplayer party games on a local WiFi network**.

It provides the hard parts — an authoritative host, clock synchronization, QoS event channels,
**fair event ordering** (buzzers), replicated state, and discovery — so app developers can focus
on game logic. **TypeScript-first:** one core runs in the browser and in Node, with no build step
for local development.

**Docs:** [TestApp.md](TestApp.md) — how to launch and use the test app · [TestingScenarios.md](TestingScenarios.md) — what's tested, at every layer.

---

## Vision

Build fun, cross-platform party games (think Jackbox / Jeopardy buzzers / collaborative drawing)
that run on a local WiFi network with low latency. Two event patterns matter:

1. **High-frequency, loss-tolerant** — taps, mouse/cursor positions, gyroscope (~30–60 Hz). Only
   the latest value matters; dropping a stale one is fine.
2. **Low-frequency, ordering-critical** — buzzer rounds where *who pressed first* must be decided
   **fairly**, independent of each player's network latency.

Design principles:

- **Authoritative host (master), not consensus.** One capable device is the master; everyone else
  connects to it. Lowest latency for ordering and far simpler than a distributed agreement
  protocol — a good fit for a single LAN.
- **The library is headless.** It does networking/sync/ordering/state; the game owns all UI and
  rules. (Game logic is out of scope except where it shapes the library's capabilities.)
- **Easy to test on one machine.** The whole protocol runs deterministically in-process against a
  virtual clock and a simulated network — no sockets, no real time.

---

## Architecture

### Roles

- **Host** — a Node process (the only role that needs to open a socket). Owns the roster and
  replicated state, stamps and orders events, answers clock-sync probes, resolves buzzer rounds,
  and serves the web client + join info over HTTP.
- **Client** — anything that can open a WebSocket: a browser/PWA today (the Jackbox model), native
  later. A browser **cannot** be the host (it can't listen on a socket) — this asymmetry is
  foundational.

### Two key seams (what makes it portable + testable)

- **Transport** ([`packages/core/src/transport/transport.ts`](packages/core/src/transport/transport.ts)) —
  the core speaks only this byte/connection interface, so the same session logic runs over
  WebSocket, an in-memory simulated link, or (later) WebRTC/WebTransport unchanged.
- **Clock + Scheduler** ([`packages/core/src/clock/clock.ts`](packages/core/src/clock/clock.ts)) —
  the core depends on injected `Clock.now()` and `Scheduler.setTimeout/Interval`, *not* globals.
  Production injects real ones; the simulator injects a virtual clock + scheduler.

### Core capabilities

| Capability | Where | Notes |
|---|---|---|
| **Clock sync** | [`clock/sync.ts`](packages/core/src/clock/sync.ts) | Cristian/SNTP probes; keeps the **min-RTT** sample (least jitter); periodic re-sync for drift. Maps local time → shared session time. |
| **QoS channels** | [`session/*`](packages/core/src/session) | `reliable-ordered` (lobby, buzzers, state) and `unreliable-sequenced` (cursor/gyro: latest-wins, stale-drop by sequence number). |
| **Fair buzzers** | [`ordering/buzzer.ts`](packages/core/src/ordering/buzzer.ts) | Ranks by each client's **synced source timestamp**, not arrival order — so latency doesn't decide the winner. A *fairness window* bounds how long the host waits for slow-but-earlier presses; deterministic tie-break. |
| **Event ordering** | [`session/host.ts`](packages/core/src/session/host.ts) | Host is the single serialization point; assigns a global order and re-broadcasts. |
| **Replicated state** | [`session/host.ts`](packages/core/src/session/host.ts) | Host-authoritative; snapshot on join + deltas on change. |
| **Serialization** | [`protocol/codec.ts`](packages/core/src/protocol/codec.ts) | Pluggable `Codec`. Defaults to **JSON** (debuggable); MessagePack is a planned drop-in. |

### Transport (v1) and discovery

- **WebSocket** is the v1 baseline — the only transport that works *everywhere incl. browsers* and
  is plenty fast on a clean LAN. `unreliable-sequenced` degrades gracefully over WebSocket (still
  reliable in transit; the core drops stale packets by sequence number). WebRTC/WebTransport are
  future upgrades behind the transport seam.
- **Discovery** — the host prints a **room code + LAN URL**; players join by opening that URL
  (browsers can't do mDNS). Native mDNS is a later milestone.

### What the app configures vs. implements

The library is headless; the game/app provides: player identity; channel ids it sends on; the
buzzer round lifecycle + fairness window; the replicated state shape; UI/rendering; and event
handlers (`on('event' | 'state' | 'roster' | 'buzzerResolved' | …)`). The host learns the channel
QoS map and hands it to clients at join.

---

## Repository layout (npm workspaces)

| Package | Purpose |
|---|---|
| [`@protosniffer/core`](packages/core) | Session, clock sync, channels, ordering, buzzer, state, codec, and the `Transport` / `Clock` / `Scheduler` seams. Zero runtime deps. |
| [`@protosniffer/transport-memory`](packages/transport-memory) | In-memory star network with per-link latency/jitter/loss — for the sim and tests. |
| [`@protosniffer/transport-ws`](packages/transport-ws) | WebSocket transport. `/client` (browser-safe, global `WebSocket`) + `/server` (Node `ws`). |
| [`@protosniffer/sim`](packages/sim) | Deterministic harness: virtual clock/scheduler, network model, seeded RNG, bot clients. |
| [`@protosniffer/host`](packages/host) | Host runtime: HTTP static + `/info` + WebSocket on one port, wired to a core `Host`. Prints the LAN join URL + room code. |
| [`apps/drawing-party`](apps/drawing-party) | **Reference test app** exercising the full feature set. |

---

## Quick start

```bash
npm install
npm test            # deterministic sim + unit tests (no sockets, no real time)
npm run host        # build the app, start the host, then open the printed URL in tabs/phones
```

`npm run host` prints something like:

```
  Room code : 4ANR
  Local     : http://localhost:8080
  LAN       : http://10.0.0.61:8080   <- open on phones on the same WiFi
```

Open **http://localhost:8080** in two or more browser tabs (or open the LAN URL on a phone on the
same WiFi). You'll get a lobby, a shared canvas, live cursors, and a buzzer. The UI is responsive —
**phones show just the canvas + BUZZ button**, with the canvas filling the screen.

---

## The reference app: Drawing Party

A collaborative drawing party game that wires up every library feature:

- **Lobby & join** — room code + LAN URL; roster with ready states. Responsive: full sidebar on
  desktop, **just the canvas + BUZZ button** on phones.
- **Collaborative drawing** — strokes go on a `reliable-ordered` channel so everyone's canvas
  matches; pointer positions go on an `unreliable-sequenced` channel for live cursors.
- **Live cursors** — each player's labeled, colored pointer, rendered from the high-frequency
  channel + roster lookup.
- **Buzzer round** — any client starts a round; the host resolves a fair ranking (winner + offsets)
  using synced source timestamps.

### Running it

| Goal | Command | Notes |
|---|---|---|
| **One-machine demo** | `npm run host` | Builds the app and serves it + WS on `:8080`. Open the URL in several tabs. Phones on the same WiFi open the printed LAN URL. |
| **Iterate on the UI** | `npm run dev:host` *(terminal 1)* + `npm run dev:app` *(terminal 2)* | Vite dev server (`:5173`) with HMR; it proxies `/ws` and `/info` to the host on `:8080`. |
| **Just build the client** | `npm run build:app` | Outputs `apps/drawing-party/dist`. |

`PORT=9000 npm run host` changes the port.

---

## Testing

Layered, with the deterministic simulator as the centerpiece.

| Layer | Command | What it covers |
|---|---|---|
| **Unit + deterministic sim** | `npm test` | Clock-sync math/convergence, buzzer fairness under latency, ordered delivery, stale-drop — all on a virtual clock + in-memory network. Fully reproducible, no real time. |
| **Types** | `npm run typecheck` | Whole monorepo (`tsc --noEmit`). |
| **WS smoke (one machine)** | `npx tsx e2e/smoke.ts` | Boots the real host in-process; two real WS clients do connect → clock-sync → reliable stroke → fair buzzer round. |
| **HTTP/serve check** | `npx tsx e2e/http-check.ts` | Host serves the built client + `/info`. |
| **Browser (visual)** | `npm run build:app && npm run dev:host` then `node e2e/visual.mjs` | Drives two headless-Chromium contexts through the full UI flow and writes screenshots to `e2e/shots/`. Requires `npx playwright install chromium` once. |

The headline simulation test ([`packages/sim/src/integration.test.ts`](packages/sim/src/integration.test.ts))
proves fairness: a player on a **120 ms** link who presses *earlier in source time* beats a player
on a **10 ms** link who presses later — even though the low-latency packet reaches the host first.

---

## Status & roadmap

**M1 (local single-machine loop) — working:** core protocol, deterministic sim + tests, WebSocket
transport, host runtime, and the Drawing Party app, all verified via tests + an end-to-end browser
run.

**Next (M2+):** mDNS discovery for native clients; reconnect/heartbeats; PWA + phones over real
WiFi; bot load/soak + network-impairment fuzzing; MessagePack codec. Later: WebRTC/WebTransport
behind the transport seam; host auto-election/migration. See the design plan for details.
