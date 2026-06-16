# Testing Scenarios

What protoSniffer verifies, at each layer, and how to reproduce it. The strategy is a pyramid: a
fast deterministic simulator at the base, then real-socket and real-browser checks on top.

| Layer | Command | Real time? | Real sockets? | Real browser? |
|---|---|---|---|---|
| Unit + deterministic sim | `npm test` | No (virtual clock) | No (in-memory) | No |
| Types | `npm run typecheck` | — | — | — |
| WS smoke | `npx tsx e2e/smoke.ts` | Yes | Yes (localhost) | No |
| HTTP/serve | `npx tsx e2e/http-check.ts` | Yes | Yes | No |
| Browser visual | `node e2e/visual.mjs` | Yes | Yes | Yes (headless) |
| Manual / cross-device | see below | Yes | Yes | Yes |

---

## 1. Deterministic unit + simulation tests (`npm test`)

Run the whole protocol in one process against a **virtual clock** and an **in-memory network** with
configurable latency/jitter/loss. Fully reproducible (seeded RNG), no wall-clock waiting.

### Clock sync — [`packages/core/src/clock/sync.test.ts`](packages/core/src/clock/sync.test.ts)

| Scenario | Asserts |
|---|---|
| Recover offset + RTT from a symmetric probe | With one-way delay 50 ms and a 1000 ms clock offset, the SNTP math yields `offset = 1000`, `rtt = 100`. |
| Minimum-RTT selection | Given a clean sample (rtt 100) and a jittery one (rtt 300), the estimator keeps the **low-RTT** sample's offset; a later rtt-50 sample replaces it. |
| Map local → session time | `sessionTime()` adds the offset to local time. |
| Not ready before any sample | Reports `ready=false`, `offset=0` until the first probe completes. |

*Why it matters:* fair buzzers depend on a trustworthy offset; min-RTT selection is what rejects
WiFi jitter.

### Buzzer fairness — [`packages/core/src/ordering/buzzer.test.ts`](packages/core/src/ordering/buzzer.test.ts)

| Scenario | Asserts |
|---|---|
| Rank by source timestamp | Buzzes at stamps 100/50/75 resolve to order B, C, A with offsets 0/25/50 ms. |
| Earliest stamp per player | A later buzz from the same player is ignored; an earlier one replaces. |
| Deterministic tie-break + closed window | Exact-tie stamps resolve to the same order every run (hash tie-break); a buzz arriving **after** resolution is rejected. |

### Integration — [`packages/sim/src/integration.test.ts`](packages/sim/src/integration.test.ts)

| Scenario | Setup | Asserts |
|---|---|---|
| Clock-sync convergence | Client clock skewed by **+50 s**, link 30 ms ± 5 ms jitter | Recovered offset within **5 ms** of true; session time ≈ host time. |
| **Buzzer fairness under latency** (headline) | Player A on a **120 ms** link presses 5 ms *earlier in source time*; Player B on a **10 ms** link presses later | **A wins** even though B's packet reaches the host first. This is the core fairness guarantee. |
| Ordered events + state replication | A sends a `reliable-ordered` event; host patches state | B receives the event (correct sender/payload); B's replicated state reflects the patch. |
| Stale-drop on the unreliable channel | A streams cursor packets over a high-jitter link that reorders them | The receiver only ever sees **monotonically increasing** sequence numbers — stale packets are dropped (latest-wins). |

---

## 2. WebSocket smoke test (`npx tsx e2e/smoke.ts`)

Boots the real Drawing Party host in-process and connects **two real WebSocket clients** (Node's
global `WebSocket`). Steps and assertions:

1. Both clients fire `connected` and their `clockReady` promises resolve → prints offset/RTT.
2. Client A sends a stroke on the `reliable-ordered` channel → **B receives it** with `from === A`.
3. A sends a `control` **clear** → **B receives it and the host stays up** (regression guard: the
   old glue re-broadcast clear into the host's own listener and stack-overflowed).
4. A opens a buzzer round (control event); both buzz on `buzzerOpen` → A receives `buzzerResolved`
   with **2 ranked players**.

Exits non-zero on any timeout/assertion failure. This proves the same core logic that passes in the
simulator also works over actual sockets + the JSON codec + framing.

## 3. HTTP / serve check (`npx tsx e2e/http-check.ts`)

Confirms the host serves the **built client** (`GET /` returns the app HTML) and the **join info**
endpoint (`GET /info` returns `roomCode` + `lanUrl`). Exits non-zero otherwise.

## 4. Browser visual test (`node e2e/visual.mjs`)

Drives **two headless-Chromium contexts** (Alice + Bob) through the real UI against a running host
and writes screenshots to [`e2e/shots/`](e2e/shots). It asserts no console/page errors and captures:

| Screenshot | Verifies |
|---|---|
| `1-a-lobby.png` | Lobby renders: room code, **QR image**, name input, Ready, roster with both players. |
| `2-a-drawing.png` | Alice's own strokes render locally. |
| `3-b-sees-drawing.png` | **Bob's screen shows Alice's strokes** (cross-client reliable drawing) **and Alice's labeled live cursor** (high-frequency channel + roster lookup). |
| `4-a-results.png` / `5-b-results.png` | Replicated **prompt** + phase, **both players' strokes/cursors**, and the **buzzer results** (winner 🏆 + offset). |

Setup once: `npx playwright install chromium`. Host must be up (`npm run host`).

---

## 5. Manual / cross-device scenarios

Run with `npm run host` + multiple tabs, or real devices on the same WiFi.

| # | Scenario | Steps | Expected |
|---|---|---|---|
| M1 | Lobby & discovery | Start host; open the LAN URL / scan QR on a phone | Phone joins; appears in everyone's **Players** list. |
| M2 | Collaborative drawing | Draw in tab A | Strokes appear in tabs B, C… with A's color; order is consistent. |
| M3 | Live cursors | Move the pointer in A | A's labeled, colored cursor moves in the other tabs; idle cursors fade after ~4 s. |
| M4 | Fair buzzer | Click **New round**; have several players hit **BUZZ** near-simultaneously | A winner is crowned with per-player **offset (ms)**; ranking reflects *source* press time, not who is on the faster connection. |
| M5 | Fairness under asymmetry | Put one phone far from the router (or throttle it); both buzz at the same instant | The earlier *press* still wins — latency doesn't decide it. |
| M6 | Clear | Click **Clear canvas** | Every client's canvas clears. |
| M7 | Join/leave | Open/close tabs | Roster updates everywhere; host console logs joins. |
| M8 | Late joiner | Draw, then open a new tab | New tab sees the current **phase/prompt** but a **blank canvas** (strokes aren't replayed — known v1 behavior). |

---

## Feature coverage matrix

| Feature | Sim/unit | WS smoke | Browser | Manual |
|---|:--:|:--:|:--:|:--:|
| Clock synchronization | ✅ | ✅ | ✅ | ✅ |
| Buzzer fairness (source-time ranking) | ✅ | ✅ | ✅ | ✅ (M4/M5) |
| Reliable-ordered events (strokes) | ✅ | ✅ | ✅ | ✅ (M2) |
| Unreliable-sequenced + stale-drop (cursors) | ✅ | — | ✅ | ✅ (M3) |
| Replicated state (snapshot/delta) | ✅ | — | ✅ | ✅ (M8) |
| Roster / lobby | — | ✅ | ✅ | ✅ (M1/M7) |
| Discovery (room code + QR + `/info`) | — | ✅ (`/info`) | ✅ | ✅ (M1) |
| Static serving | — | — | ✅ | ✅ |

---

## Not yet covered (future milestones)

These are intentionally out of scope for M1 and tracked for later:

- **mDNS discovery** for native clients (today: QR/room code only).
- **Reconnection / heartbeats / host migration** — disconnect handling is minimal.
- **Real packet loss on WiFi** — the sim models loss/jitter, but no automated test runs over a
  lossy real network yet.
- **Load / soak** — a bot harness exists ([`packages/sim/src/bot.ts`](packages/sim/src/bot.ts)) but
  there is no long-running N-player soak test asserting p99 latency / memory / drift.
- **Network-impairment fuzzing** across many seeds as a dedicated suite.
- **MessagePack codec** (currently JSON) and a wire-protocol conformance snapshot.
- **Formal Playwright spec** wired into `npm run e2e` (the `e2e/visual.mjs` driver is the precursor).
