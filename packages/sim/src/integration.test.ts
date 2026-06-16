import { describe, expect, it } from 'vitest';
import type { ChannelDef, ClientEvent } from '@protosniffer/core';
import { createHost, joinSession } from '@protosniffer/core';
import { SimClock, createSimWorld, makeLink, perfectLink } from '@protosniffer/sim';

const GAME = { name: 'test', protocolVersion: 1 };
const CHANNELS: ChannelDef[] = [
  { id: 'cursor', qos: 'unreliable-sequenced' },
  { id: 'chat', qos: 'reliable-ordered' },
];

describe('integration: host + clients over a simulated network', () => {
  it('synchronizes client clocks to within a few ms despite a large skew', () => {
    const world = createSimWorld({ seed: 42 });
    const host = createHost({
      game: GAME,
      transport: world.network.serverTransport,
      clock: new SimClock(world.rt),
      scheduler: world.scheduler,
      channels: CHANNELS,
    });
    const client = joinSession({
      game: GAME,
      transport: world.network.connectClient(makeLink({ latencyMs: 30, jitterMs: 5 })),
      identity: { name: 'A' },
      clock: new SimClock(world.rt, { skew: 50_000 }), // client clock is 50s off
      scheduler: world.scheduler,
    });

    world.advance(2000);

    expect(client.isClockReady()).toBe(true);
    // Recovered offset ≈ -50s (host − client); session time ≈ host time.
    expect(Math.abs(client.clockOffset - -50_000)).toBeLessThan(5);
    expect(Math.abs(client.now() - host.now())).toBeLessThan(5);
  });

  it('resolves a buzzer fairly: earliest *source* time wins despite higher latency', () => {
    const world = createSimWorld({ seed: 7 });
    const host = createHost({
      game: GAME,
      transport: world.network.serverTransport,
      clock: new SimClock(world.rt),
      scheduler: world.scheduler,
      channels: CHANNELS,
    });
    // A is far away (120ms) with a +50s clock; B is close (10ms) with a -2s clock.
    const a = joinSession({
      game: GAME,
      transport: world.network.connectClient(makeLink({ latencyMs: 120 })),
      identity: { name: 'A' },
      clock: new SimClock(world.rt, { skew: 50_000 }),
      scheduler: world.scheduler,
    });
    const b = joinSession({
      game: GAME,
      transport: world.network.connectClient(makeLink({ latencyMs: 10 })),
      identity: { name: 'B' },
      clock: new SimClock(world.rt, { skew: -2_000 }),
      scheduler: world.scheduler,
    });

    let resolved: { ranking: { playerId: string }[] } | null = null;
    host.on('buzzerResolved', (r) => {
      resolved = r;
    });

    world.advance(2000); // connect + clock-sync
    const aId = a.playerId!;
    const bId = b.playerId!;

    host.openBuzzerRound('r1', 300);
    // A presses 5ms earlier in session time, but its packet arrives ~110ms later.
    world.scheduler.setTimeout(() => a.buzz('r1'), 0);
    world.scheduler.setTimeout(() => b.buzz('r1'), 5);
    world.advance(1000);

    expect(resolved).not.toBeNull();
    const ranking = resolved!.ranking;
    // A wins on source time even though B's buzz reached the host first.
    expect(ranking[0]?.playerId).toBe(aId);
    expect(ranking[1]?.playerId).toBe(bId);
  });

  it('counts every buzz in an open round and ignores buzzes once it is closed', () => {
    const world = createSimWorld({ seed: 99 });
    const host = createHost({
      game: GAME,
      transport: world.network.serverTransport,
      clock: new SimClock(world.rt),
      scheduler: world.scheduler,
      channels: CHANNELS,
    });
    const mk = (name: string) =>
      joinSession({
        game: GAME,
        transport: world.network.connectClient(makeLink({ latencyMs: 15 })),
        identity: { name },
        clock: new SimClock(world.rt),
        scheduler: world.scheduler,
      });
    const a = mk('A');
    const b = mk('B');
    const c = mk('C');

    const resolutions: { roundId: string; ranking: { playerId: string }[] }[] = [];
    host.on('buzzerResolved', (r) => resolutions.push(r));

    world.advance(2000); // connect + clock-sync
    const [aId, bId, cId] = [a.playerId!, b.playerId!, c.playerId!];

    // Three parties buzz in the SAME open round, at increasing source times.
    host.openBuzzerRound('r1', 300);
    world.scheduler.setTimeout(() => a.buzz('r1'), 0);
    world.scheduler.setTimeout(() => b.buzz('r1'), 10);
    world.scheduler.setTimeout(() => c.buzz('r1'), 20);
    world.advance(1000); // fairness window (300ms) elapses -> resolves once

    expect(resolutions).toHaveLength(1);
    // The full buzz order is reported, ranked by source time.
    expect(resolutions[0]!.ranking.map((e) => e.playerId)).toEqual([aId, bId, cId]);

    // A buzz after the round has CLOSED is not counted: no re-resolution, and the
    // ranking does not change.
    world.scheduler.setTimeout(() => b.buzz('r1'), 0);
    world.advance(1000);
    expect(resolutions).toHaveLength(1);
    expect(resolutions[0]!.ranking).toHaveLength(3);

    // A buzz for a round that was never opened is ignored entirely.
    world.scheduler.setTimeout(() => a.buzz('never-opened'), 0);
    world.advance(1000);
    expect(resolutions).toHaveLength(1);
  });

  it('delivers ordered events between clients and replicates state', () => {
    const world = createSimWorld({ seed: 11 });
    const host = createHost({
      game: GAME,
      transport: world.network.serverTransport,
      clock: new SimClock(world.rt),
      scheduler: world.scheduler,
      channels: CHANNELS,
    });
    const a = joinSession({
      game: GAME,
      transport: world.network.connectClient(makeLink({ latencyMs: 20 })),
      identity: { name: 'A' },
      clock: new SimClock(world.rt),
      scheduler: world.scheduler,
    });
    const b = joinSession({
      game: GAME,
      transport: world.network.connectClient(makeLink({ latencyMs: 20 })),
      identity: { name: 'B' },
      clock: new SimClock(world.rt),
      scheduler: world.scheduler,
    });

    const received: ClientEvent[] = [];
    b.on('event', (e) => received.push(e));
    let bState: Record<string, unknown> | null = null;
    b.on('state', (s) => {
      bState = s.state as Record<string, unknown>;
    });

    world.advance(1000);
    const aId = a.playerId!;

    a.send('chat', { msg: 'hello' });
    host.patchState({ phase: 'play', round: 1 });
    world.advance(500);

    expect(received).toHaveLength(1);
    expect(received[0]?.from).toBe(aId);
    expect(received[0]?.payload).toEqual({ msg: 'hello' });
    expect(bState).toMatchObject({ phase: 'play', round: 1 });
  });

  it('drops stale high-frequency packets so the receiver sees monotonic sequence', () => {
    const world = createSimWorld({ seed: 123 });
    createHost({
      game: GAME,
      transport: world.network.serverTransport,
      clock: new SimClock(world.rt),
      scheduler: world.scheduler,
      channels: CHANNELS,
    });
    // Heavy jitter on A's link => cursor packets reorder in flight.
    const a = joinSession({
      game: GAME,
      transport: world.network.connectClient(makeLink({ latencyMs: 50, jitterMs: 45 })),
      identity: { name: 'A' },
      clock: new SimClock(world.rt),
      scheduler: world.scheduler,
    });
    const b = joinSession({
      game: GAME,
      transport: world.network.connectClient(perfectLink),
      identity: { name: 'B' },
      clock: new SimClock(world.rt),
      scheduler: world.scheduler,
    });

    world.advance(1500); // connect + sync
    const seqs: number[] = [];
    b.on('event', (e) => {
      if (e.channel === 'cursor') seqs.push(e.seq);
    });

    for (let i = 0; i < 20; i++) {
      world.scheduler.setTimeout(() => a.send('cursor', { i }), i * 5);
    }
    world.advance(2000);

    expect(seqs.length).toBeGreaterThan(0);
    let prev = -Infinity;
    for (const s of seqs) {
      expect(s).toBeGreaterThan(prev); // latest-wins: no stale packet slips through
      prev = s;
    }
  });

  it('does not re-enter the host event handler on broadcastEvent (no feedback loop)', () => {
    const world = createSimWorld({ seed: 5 });
    const host = createHost({
      game: GAME,
      transport: world.network.serverTransport,
      clock: new SimClock(world.rt),
      scheduler: world.scheduler,
      channels: CHANNELS,
    });
    // A handler that re-broadcasts on every received event would recurse
    // infinitely if broadcastEvent fed the host's own 'event' listener.
    let hostEvents = 0;
    host.on('event', (e) => {
      hostEvents += 1;
      if (e.channel === 'chat') host.broadcastEvent('chat', { echoed: true });
    });
    const a = joinSession({
      game: GAME,
      transport: world.network.connectClient(),
      identity: { name: 'A' },
      clock: new SimClock(world.rt),
      scheduler: world.scheduler,
    });
    const b = joinSession({
      game: GAME,
      transport: world.network.connectClient(),
      identity: { name: 'B' },
      clock: new SimClock(world.rt),
      scheduler: world.scheduler,
    });
    const bGot: unknown[] = [];
    b.on('event', (e) => {
      if (e.channel === 'chat') bGot.push((e.payload as { echoed?: boolean }).echoed ?? false);
    });

    world.advance(1000);
    a.send('chat', { hi: true });
    world.advance(500);

    expect(hostEvents).toBe(1); // exactly one client event; no recursion
    expect(bGot).toContain(true); // B still receives the host's echo
  });
});
