/** Verifies the host serves the built client and the /info join endpoint. */
import '../apps/drawing-party/server';

const base = process.env.BASE ?? 'http://localhost:8080';
const info = (await (await fetch(`${base}/info`)).json()) as { roomCode?: string; lanUrl?: string };
const html = await (await fetch(`${base}/`)).text();
const servesApp = html.toLowerCase().includes('<!doctype html');

console.log('  /info ->', JSON.stringify(info));
console.log(`  /     -> ${html.length} bytes, html=${servesApp}`);
process.exit(servesApp && !!info.roomCode && !!info.lanUrl ? 0 : 1);
