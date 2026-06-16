# Plan: `protoSniffer` — a cross-platform LAN real-time multiplayer library

## Context

We're building a **library** (not a game) that lets developers create real-time, multiplayer
party games and apps over a **local WiFi network**. It must handle two event patterns with
strict latency/ordering needs:

1. **High-frequency, loss-tolerant** — taps, clicks, mouse/cursor positions, gyroscope vectors
   (~30–60 Hz). Latest value matters; occasional drops are fine.
2. **Low-frequency, ordering-critical** — buzzer rounds (Jeopardy / Family Feud) where *who
   pressed first* must be resolved **fairly**, independent of each player's network latency.

Game business logic is explicitly **out of scope** except where it dictates library
capabilities. We must also ship **test/demo apps** that validate the library across platforms,
and it must be **easy to exercise the core logic on a single machine** during development.

Three Explore agents researched transport, clock-sync/ordering, and language/testing. Findings
converged. The user confirmed four foundational decisions:

- **Core language:** TypeScript-first (one core for browser + Node).
- **Mobile target:** Browser / PWA (the Jackbox join model).
- **Topology:** Designated / elected authoritative **host** (master), clients connect to it.
- **First milestone:** Local single-machine loop (Node host + several browser tabs) + a
  deterministic simulation harness.

### Key technical realities driving the design
- A **browser cannot open a listening socket**, so the **host must be a Node/native process**;
  players can be browsers. This asymmetry is foundational, not a limitation to design around.
- **WebSocket** is the only transport that works *everywhere incl. browsers* and is fast enough
  on a clean LAN (~5–15 ms RTT) for both event patterns → it is the v1 baseline. WebRTC
  DataChannel (unreliable) / WebTransport are later upgrades behind a transport abstraction.
- **Fair buzzers** require **per-client clock synchronization** (Cristian/SNTP-style) so events
  are ranked by *source* timestamp, not arrival time. This is the hard part, not transport.
- **Discovery:** native host can advertise via **mDNS/Bonjour**; browsers join via **QR / room
  code / URL** (browsers can't do mDNS).

---

## Goals / Non-goals

**Goals**
- A platform-agnostic TS core: session/lobby, authoritative host, clock sync, QoS event
  channels, fair event ordering (buzzer primitive), minimal replicated state.
- Pluggable **transport** + **discovery**; WebSocket transport + in-memory sim transport in v1.
- A **deterministic simulation harness** (virtual clock + modeled network) as a first-class
  testing tool, plus a cross-platform reference app (**Drawing Party**) and minimal examples.

**Non-goals (v1)**
- Game rules/UI, matchmaking over the internet, NAT traversal/TURN, anti-cheat, persistence,
  voice/video, true-native (Swift/Kotlin) clients, WebRTC/WebTransport (kept as upgrade path).

**Scale assumption:** design for ~2–30 players on one LAN (party-game range).

---

## Architecture

### Roles
- **Host (authoritative master):** Node process (CLI now; embeddable in Tauri/Electron later).
  Owns session state, timestamps/orders events, runs buzzer resolution, serves the web client +
  room code/QR over HTTP, advertises via mDNS (later). v1 = explicit host; auto-election &
  migration are M3.
- **Client:** browser/PWA (v1). Connects, clock-syncs, sends events on QoS channels, receives
  ordered events + state snapshots/deltas.

### Core building blocks (all transport-agnostic)
- **Clock sync** — SNTP/Cristian handshake per client: client sends `t0`; host returns receive
  `t1` + send `t2`; client records `t3`. `offset = ((t1−t0)+(t2−t3))/2`, `rtt = (t3−t0)−(t2−t1)`.
  Keep the **min-RTT** sample (or filtered median) across N probes; **periodic re-sync** for
  drift. Use `performance.now()` for monotonic local time; account for **browser timer
  coarsening** (Spectre mitigations) by averaging samples. Expect a few ms accuracy on WiFi.
- **QoS channels** — `reliable-ordered` (lobby, buzzers, state) and `unreliable-sequenced`
  (cursor/gyro: per-message sequence number, latest-wins, drop stale). Over WebSocket both ride
  the TCP connection; `unreliable-sequenced` is coalesced/latest-wins at the app layer in v1 and
  maps natively to a real unreliable transport later.
- **Event timestamping & ordering** — every event stamped at source with synced session time;
  host keeps an ordered log and broadcasts ordered delivery.
- **Buzzer / race primitive** — host opens a round; on first buzz, waits a small tunable
  **fairness window** (~20–50 ms ≈ max clock-sync error + jitter) to collect near-simultaneous
  presses, then **ranks by source timestamp** with a deterministic tie-break (e.g. clientId
  hash). Trades a tiny, bounded latency for fairness; window is configurable.
- **High-frequency handling** — client samples at a fixed tick rate, sends latest + seq;
  receivers drop stale and may interpolate/dead-reckon. Library provides the plumbing, not the
  interpolation policy.
- **Replicated state** — host-authoritative room state: snapshot on join + deltas on change over
  `reliable-ordered`. Minimal in v1 (roster, round state); generic container, not game rules.
- **Serialization** — **MessagePack** (`@msgpack/msgpack`) tagged-union messages; JSON mode for
  debugging. **Versioned wire protocol** with a handshake.

### Transport abstraction (the key seam for portability + testing)
```ts
interface Transport {
  send(peerId: string, channelId: string, data: Uint8Array, qos: Qos): void;
  onMessage(cb): void;  onConnect(cb): void;  onDisconnect(cb): void;  close(): void;
}
```
v1 impls: **WebSocket** (Node `ws` server; browser native `WebSocket`) and **in-memory** (sim).
Later: WebRTC DataChannel, WebTransport — no core changes.

### Determinism seam (the key seam for "easy local testing")
Core depends on injected **`Clock`** (`now()`) and **`Scheduler`** (`setTimeout`/`interval`)
interfaces — **not** global timers. Production injects real impls; the sim injects a **virtual
clock + scheduler**. This makes the whole protocol runnable in-process, fast, and reproducible
without mocking globals.

### Discovery
- **Browser (v1):** host shows **room code + QR** (QR encodes the LAN URL `http://<ip>:<port>`);
  manual room-code entry as fallback (no-camera / non-HTTPS LAN).
- **Native (M2):** mDNS advertise/browse via `bonjour-service`.

---

## Application configuration & integration surface

The library is **headless** — it provides networking, sync, ordering, and state plumbing; the
game/app on top configures values and implements handlers/schemas/UI. **Legend:** `[set]` = a
value/option to configure; `[impl]` = a callback/schema/UI the app provides.

**Session & identity**
- `[set]` Game/service name + wire-protocol version (mDNS advertisement + handshake compatibility gate).
- `[set]` Role: start as host vs join as client.
- `[set]` Max players, join policy (open/locked), allow-rejoin, whether lobby "ready" is required.
- `[impl]` Player identity: display name, avatar, stable player id.

**Transport & discovery**
- `[set]` Transport + params: listen port (or auto/0) and bind address (host); target URL (client).
- `[set]` Serialization mode: MessagePack (default) or JSON (debug).
- `[set]` (optional) TLS cert/key — only if HTTPS is required for camera-based QR scanning.
- `[set]` mDNS service type/name (native discovery, M2).
- `[impl]` Join UI: render room code + QR (library supplies the URL/payload); scan/entry UI on clients.

**Clock sync**
- `[set]` Probes per sync, probe spacing, periodic re-sync interval (sensible defaults provided).

**Channels & events**
- `[impl]` Channel definitions: name + QoS (`reliable-ordered` | `unreliable-sequenced`) per stream.
- `[set]` High-frequency send tick rate (Hz)/sampling + coalescing for `unreliable-sequenced` channels.
- `[impl]` Event payload schemas/types (the library is payload-agnostic).
- `[impl]` Receive-side smoothing (interpolation / dead-reckoning) — optional, app-owned.

**Buzzer / race**
- `[set]` Fairness window (ms) per round.
- `[set]` Tie-break policy (deterministic default; overridable).
- `[impl]` Round lifecycle (open/close) and how many winners to surface (first only vs full ranking).

**Replicated state**
- `[impl]` Room/game state shape + reducers/validators (library handles snapshot/delta; the content
  and host-authority rules are the app's).

**Lifecycle handlers**
- `[impl]` onPlayerJoined / onPlayerLeft / onDisconnect / onReconnect.
- `[impl]` onEvent (ordered) / onStateSnapshot / onStateDelta; onHostMigration (later).
- `[set]` Heartbeat interval + disconnect timeout (defaults tunable).

**UI** — `[impl]` everything visual (lobby, QR, buzzer, cursors, canvas). The library renders nothing.

---

## Repo / package structure (pnpm monorepo, TypeScript)

Working npm scope `@protosniffer/*` (rename later). Greenfield — these are **new** packages; the
existing empty `src/` is replaced by `packages/`. (Note: the on-disk `documentation /` folder has
a stray trailing space; leave the requirements doc where it is.)

```
packages/
  core/            @protosniffer/core   — session, clock sync, channels, ordering, buzzer,
                                          state, protocol+serialization, Transport & Clock/
                                          Scheduler interfaces, public API (index.ts)
  transport-ws/    @protosniffer/transport-ws      — Node `ws` server + browser WS client
  transport-memory/@protosniffer/transport-memory  — in-memory transport for sim/tests
  discovery-mdns/  @protosniffer/discovery-mdns     — Node mDNS (bonjour-service)   [M2]
  host/            @protosniffer/host   — host runtime: WS server + HTTP (serves client + QR/
                                          room code) + CLI (`protosniffer-host`)
  sim/             @protosniffer/sim    — virtual clock+scheduler, network model
                                          (latency/jitter/loss/reorder), bot clients
apps/
  drawing-party/      Vite browser + PWA REFERENCE APP (headline cross-platform test app):
                      lobby (QR/room code) + collaborative drawing (high-freq pointer/gyro) +
                      live cursors + buzzer round. Desktop host; phones join over WiFi.
  buzzer-demo/        (optional) minimal single-feature example — low-freq ordering only
  cursor-party-demo/  (optional) minimal single-feature example — high-freq cursor/gyro only
```
Representative core paths: `packages/core/src/clock/sync.ts`, `.../channels/qos.ts`,
`.../ordering/buzzer.ts`, `.../transport/transport.ts`, `.../protocol/messages.ts`,
`.../index.ts`.

---

## Reference / cross-platform test app — "Drawing Party"

A single web app (Vite, PWA-installable) that **wires up every configuration item in the section
above** and exercises the **full feature set** across desktop + mobile browsers. It is both a
manual playground and a Playwright-driven validation target, and serves as the living example of
the config surface. It is the headline test app; the two minimal demos remain optional
single-feature isolations.

Concept — a simplistic collaborative drawing party game:
- **Lobby & join** — desktop runs the host and shows a **room code + QR**; phones join via
  browser/PWA on the same WiFi; roster + ready-state. *(discovery, identity, lobby)*
- **Collaborative drawing (high-frequency path)** — every device draws on one shared canvas;
  pointer (mouse/touch) and optional **gyro tilt** stream over an `unreliable-sequenced` channel
  at ~60 Hz; host broadcasts; clients render all strokes live with optional interpolation.
  *(high-freq channel, latest-wins, sequencing, dead-reckoning)*
- **Live pointer/cursor tracker** — everyone's labeled cursors shown in real time — the direct
  visual test of the "mouse position tracker" + clock-stamped ordering.
- **Buzzer round (reliable/ordered path)** — a "first to guess / lock-in" mechanic: players buzz,
  the host resolves a **fair ranking** via the fairness window + synced source timestamps and
  displays the winner and per-player offsets. *(buzzer fairness, clock sync)*
- **Replicated state** — prompt, round phase, roster, and a canvas snapshot so late joiners sync.

Builds incrementally: M1 runs it locally (Node host + several browser tabs: buzzer + drawing +
live cursors); M2 extends it to phones joining over **real WiFi via QR**, PWA install, and gyro
input.

---

## Recommended libraries (stable/mature, validated in research)
- **Workspaces/build:** pnpm, TypeScript, `tsup`/`esbuild`, **Vite 5** (demo apps).
- **Transport/host:** **`ws` 8.21** (Node WS server), browser native `WebSocket`, native `http`
  (or a tiny framework) to serve client + QR endpoint.
- **Serialization:** **`@msgpack/msgpack`**.
- **Discovery (M2):** **`bonjour-service` v2** (avoid the unmaintained `bonjour`). QR via
  `nayuki/QR-Code-generator`; QR scanning via `jsQR`.
- **Testing:** **Vitest 2.x**, **`@sinonjs/fake-timers` 11.x** (where global mocking is handy;
  the injected virtual scheduler is preferred), **Playwright 1.48+** (multi-tab e2e).
- **Upgrade path (M3, not v1):** `node-datachannel` 0.35 (WebRTC), WebTransport when Node server
  support matures; optional Tauri 2 / Electron host shell; optional Capacitor 6 mobile wrap.

---

## Testing strategy (layered; sim harness is the centerpiece)

1. **Deterministic simulation (unit/integration):** run host + N virtual clients in one process
   over `transport-memory` with the **virtual clock/scheduler**; advance time; assert clock-sync
   convergence, ordered delivery, and buzzer fairness. Zero wall-clock, fully reproducible.
2. **Network-impairment fuzz:** parameterize the sim network (latency distribution, jitter, loss
   %, reorder); run buzzer-fairness across many seeds; assert ranking matches source-time order
   within the fairness window.
3. **Local multi-tab e2e (the chosen M1 milestone):** Node host on localhost + multiple browser
   tabs of **Drawing Party** via **Playwright**; simulate concurrent buzzes; assert identical
   resolved ranking and live cursor/stroke updates across tabs.
4. **Headless bot load/soak (M2):** Node bot clients generate synthetic high-freq + buzzer
   streams; measure p99 latency, drop rate, memory growth, clock drift over ~30 min.
5. **Protocol conformance (later):** golden-file snapshots of the wire protocol to guard against
   drift and to validate any future non-TS core.

**CI:** typecheck + lint + Vitest (layers 1–2) on every push; Playwright (layer 3) on a
chromium/firefox/webkit matrix.

---

## Milestones

**M0 — Scaffold + determinism seam.** pnpm monorepo, tsconfig, Vitest/ESLint/Prettier, CI.
`core` skeleton with injected `Clock`/`Scheduler` + `Transport` interfaces, msgpack protocol &
tagged messages. `transport-memory` + `sim`. First deterministic tests: handshake + clock-sync
convergence.

**M1 — Core protocol + local loop (chosen first milestone).** Session/lobby + roster +
designated host; clock sync; QoS channels; event ordering; buzzer primitive with fairness window;
`transport-ws`; `host` runtime (WS + HTTP serving client + room code/QR); the **Drawing Party**
reference app (buzzer + collaborative drawing + live cursors) running as Node host + several
browser tabs on one machine; Playwright e2e.

**M2 — Real WiFi + resilience.** mDNS discovery (`discovery-mdns`); reconnect/rejoin, heartbeats,
disconnect handling; PWA packaging; **Drawing Party** extended so phones join over real WiFi via
QR + PWA install + gyro input; cross-device testing (laptop host + phones); bot load/soak +
impairment fuzz tuning of the fairness window.

**M3 — Performance & transport upgrades (as needed).** WebRTC DataChannel transport (unreliable
high-freq channel; host signals over existing WS; handle LAN mDNS-candidate quirks); host
auto-election/migration. Stretch: WebTransport, Rust-core port behind the same protocol, Capacitor
native wrap.

---

## Risks & mitigations
- **Clock-sync accuracy on consumer WiFi + browser timer coarsening** (core risk) → multi-sample
  min-RTT filtering, periodic re-sync, tunable fairness window; validate via impairment fuzz.
- **TCP head-of-line blocking for high-freq under loss** → app-layer latest-wins coalescing in
  v1; WebRTC unreliable channel in M3 if measurements demand it.
- **QR camera needs HTTPS (plain `http` on LAN)** → manual room-code fallback; document
  self-signed / `host.local` options.
- **Linux mDNS needs avahi** → document; QR/room-code path works without mDNS regardless.
- **Wire-protocol drift** → version handshake + golden conformance snapshots.

---

## Verification (end-to-end)
- `pnpm test` → deterministic sim + unit (virtual clock / in-memory net): asserts clock-sync
  convergence and buzzer fairness across seeds with no real time or sockets.
- `pnpm dev:host` → start Node host; open N browser tabs of **Drawing Party**; run a buzzer round
  and collaborative drawing; observe consistent ordering, live cursors, and fair buzzer ranking.
- `pnpm e2e` → Playwright spins host + multiple browser contexts of Drawing Party, fires
  concurrent buzzes, asserts identical resolved ranking across clients.
- **Real WiFi (M2):** host **Drawing Party** on a laptop; phones scan the QR to join, draw, and
  buzz; verify join, live cursors, and fair buzzer ranking under real jitter.
- `pnpm soak` (M2) → bots for ~30 min; check p99 latency, drops, memory, drift.
