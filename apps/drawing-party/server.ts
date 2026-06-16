import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HOST_SENDER } from '@protosniffer/core';
import { startHost } from '@protosniffer/host';
import { CH, CHANNELS, GAME, INITIAL_STATE, PROMPTS } from './src/shared';

const here = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT ?? 8080);

function field(payload: unknown, key: string): unknown {
  return payload && typeof payload === 'object' ? (payload as Record<string, unknown>)[key] : undefined;
}

await startHost({
  game: GAME,
  channels: CHANNELS,
  initialState: INITIAL_STATE,
  port,
  staticDir: join(here, 'dist'),
  onHost: (host) => {
    let roundSeq = 0;

    // The library handles ordering/fairness; this is the only "game glue":
    // a client asks to start a round, and the host opens a fair buzzer round.
    // ('clear' needs no host action — the library already relays a client's
    // control event to the other clients, and the sender clears locally.)
    host.on('event', (e) => {
      if (e.channel !== CH.CONTROL || e.from === HOST_SENDER) return;
      if (field(e.payload, 'type') === 'open-round') {
        const prompt = PROMPTS[Math.floor(Math.random() * PROMPTS.length)] ?? null;
        const fairnessWindowMs = Number(field(e.payload, 'fairnessWindowMs') ?? 50);
        roundSeq += 1;
        host.patchState({ phase: 'buzzer', prompt, round: roundSeq });
        host.openBuzzerRound(`round-${roundSeq}`, fairnessWindowMs);
      }
    });

    host.on('buzzerResolved', ({ ranking }) => {
      host.patchState({ phase: 'results' });
      const winner = ranking[0];
      if (winner) {
        // eslint-disable-next-line no-console
        console.log(`  buzzer winner: ${winner.playerId} (rank 1 of ${ranking.length})`);
      }
    });

    host.on('playerJoined', (p) => {
      // eslint-disable-next-line no-console
      console.log(`  + ${p.identity.name} joined (${host.playerCount()} players)`);
    });
  },
});
