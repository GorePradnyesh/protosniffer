import type { BuzzerResultEntry, Client, PlayerInfo } from '@protosniffer/core';
import { joinSession } from '@protosniffer/core';
import { WebSocketClientTransport } from '@protosniffer/transport-ws/client';
import QRCode from 'qrcode';
import { CH, GAME } from './shared';

// ---------------------------------------------------------------- identity
const COLORS = ['#ef4444', '#f59e0b', '#10b981', '#3b82f6', '#8b5cf6', '#ec4899', '#14b8a6'];
const pick = <T>(arr: T[]): T => arr[Math.floor(Math.random() * arr.length)] as T;
const identity = {
  name: localStorage.getItem('dp-name') ?? `Player-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
  color: pick(COLORS),
};

// ---------------------------------------------------------------- dom
const byId = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const ui = {
  status: byId('status'),
  phase: byId('phase'),
  clock: byId('clock'),
  roomCode: byId('roomCode'),
  qr: byId<HTMLImageElement>('qr'),
  name: byId<HTMLInputElement>('nameInput'),
  ready: byId<HTMLInputElement>('readyToggle'),
  prompt: byId('prompt'),
  buzz: byId<HTMLButtonElement>('buzzBtn'),
  newRound: byId<HTMLButtonElement>('newRoundBtn'),
  clear: byId<HTMLButtonElement>('clearBtn'),
  results: byId('results'),
  roster: byId('roster'),
  board: byId<HTMLCanvasElement>('board'),
  overlay: byId<HTMLCanvasElement>('overlay'),
};
ui.name.value = identity.name;

// ---------------------------------------------------------------- canvas
const bctx = ui.board.getContext('2d')!;
const octx = ui.overlay.getContext('2d')!;
function resize(): void {
  const wrap = ui.board.parentElement!;
  for (const c of [ui.board, ui.overlay]) {
    c.width = wrap.clientWidth;
    c.height = wrap.clientHeight;
  }
}
window.addEventListener('resize', resize);
resize();

interface Segment {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  color: string;
  w: number;
}
function drawSegment(s: Segment): void {
  bctx.strokeStyle = s.color;
  bctx.lineWidth = s.w;
  bctx.lineCap = 'round';
  bctx.beginPath();
  bctx.moveTo(s.x0 * ui.board.width, s.y0 * ui.board.height);
  bctx.lineTo(s.x1 * ui.board.width, s.y1 * ui.board.height);
  bctx.stroke();
}
function clearBoard(): void {
  bctx.clearRect(0, 0, ui.board.width, ui.board.height);
}

// ---------------------------------------------------------------- state
const roster = new Map<string, PlayerInfo>();
interface Cursor {
  x: number;
  y: number;
  name: string;
  color: string;
  t: number;
}
const cursors = new Map<string, Cursor>();
let myId: string | null = null;
let currentRound: string | null = null;

// ---------------------------------------------------------------- connect
const wsProto = location.protocol === 'https:' ? 'wss' : 'ws';
const client: Client = joinSession({
  game: GAME,
  transport: new WebSocketClientTransport({ url: `${wsProto}://${location.host}/ws` }),
  identity,
});

client.on('connected', ({ playerId }) => {
  myId = playerId;
  setStatus('connected', true);
});
client.on('rejected', ({ reason }) => setStatus(`rejected: ${reason}`, false));
client.on('disconnected', () => setStatus('disconnected', false));
client.on('clockSynced', ({ offset, rtt }) => {
  ui.clock.textContent = `offset ${offset.toFixed(1)}ms · rtt ${rtt.toFixed(1)}ms`;
});
client.on('roster', (players) => {
  roster.clear();
  for (const p of players) roster.set(p.id, p);
  renderRoster();
});
client.on('state', ({ state }) => {
  const s = (state ?? {}) as { phase?: string; prompt?: string | null };
  ui.phase.textContent = s.phase ?? '';
  ui.prompt.textContent = s.prompt ? `Draw: ${s.prompt}` : '';
});
client.on('buzzerOpen', ({ roundId }) => {
  currentRound = roundId;
  ui.buzz.disabled = false;
  ui.buzz.textContent = 'BUZZ!';
  ui.results.innerHTML = '';
});
client.on('buzzerResolved', ({ ranking }) => {
  currentRound = null;
  ui.buzz.disabled = true;
  ui.buzz.textContent = 'BUZZ';
  renderResults(ranking);
});
client.on('event', (e) => {
  if (e.channel === CH.CURSOR) {
    const info = roster.get(e.from);
    const p = e.payload as { x: number; y: number };
    cursors.set(e.from, {
      x: p.x,
      y: p.y,
      name: info?.identity.name ?? '?',
      color: (info?.identity.color as string) ?? '#888',
      t: performance.now(),
    });
  } else if (e.channel === CH.STROKE) {
    drawSegment(e.payload as Segment);
  } else if (e.channel === CH.CONTROL && (e.payload as { type?: string })?.type === 'clear') {
    clearBoard();
  }
});

// ---------------------------------------------------------------- input
let drawing = false;
let last = { x: 0, y: 0 };
let lastCursorSent = 0;
const posOf = (ev: PointerEvent) => {
  const r = ui.overlay.getBoundingClientRect();
  return { x: (ev.clientX - r.left) / r.width, y: (ev.clientY - r.top) / r.height };
};
ui.overlay.addEventListener('pointerdown', (ev) => {
  ui.overlay.setPointerCapture(ev.pointerId);
  drawing = true;
  last = posOf(ev);
});
ui.overlay.addEventListener('pointerup', () => {
  drawing = false;
});
ui.overlay.addEventListener('pointercancel', () => {
  drawing = false;
});
ui.overlay.addEventListener('pointermove', (ev) => {
  const p = posOf(ev);
  const now = performance.now();
  if (now - lastCursorSent > 16) {
    client.send(CH.CURSOR, { x: p.x, y: p.y }); // high-frequency, unreliable
    lastCursorSent = now;
  }
  if (drawing) {
    const seg: Segment = { x0: last.x, y0: last.y, x1: p.x, y1: p.y, color: identity.color, w: 3 };
    drawSegment(seg); // local echo (host doesn't echo to the sender)
    client.send(CH.STROKE, seg); // reliable-ordered
    last = p;
  }
});

// ---------------------------------------------------------------- cursor render loop
function renderCursors(): void {
  octx.clearRect(0, 0, ui.overlay.width, ui.overlay.height);
  const now = performance.now();
  for (const [id, c] of cursors) {
    if (id === myId) continue;
    if (now - c.t > 4000) {
      cursors.delete(id);
      continue;
    }
    const x = c.x * ui.overlay.width;
    const y = c.y * ui.overlay.height;
    octx.fillStyle = c.color;
    octx.beginPath();
    octx.arc(x, y, 6, 0, Math.PI * 2);
    octx.fill();
    octx.fillStyle = '#0f172a';
    octx.font = '12px system-ui, sans-serif';
    octx.fillText(c.name, x + 10, y + 4);
  }
  requestAnimationFrame(renderCursors);
}
requestAnimationFrame(renderCursors);

// ---------------------------------------------------------------- ui handlers
ui.name.addEventListener('change', () => {
  identity.name = ui.name.value.trim() || identity.name;
  localStorage.setItem('dp-name', identity.name);
});
ui.ready.addEventListener('change', () => client.setReady(ui.ready.checked));
ui.buzz.addEventListener('click', () => {
  if (!currentRound) return;
  client.buzz(currentRound);
  ui.buzz.disabled = true;
  ui.buzz.textContent = 'buzzed ✓';
});
ui.newRound.addEventListener('click', () =>
  client.send(CH.CONTROL, { type: 'open-round', fairnessWindowMs: 50 }),
);
ui.clear.addEventListener('click', () => {
  clearBoard(); // local echo (host relays the clear to the other clients)
  client.send(CH.CONTROL, { type: 'clear' });
});

// ---------------------------------------------------------------- helpers
function setStatus(text: string, ok: boolean): void {
  ui.status.textContent = text;
  ui.status.className = ok ? 'ok' : 'bad';
}
function renderRoster(): void {
  ui.roster.innerHTML = '';
  for (const p of roster.values()) {
    const li = document.createElement('li');
    li.textContent = `${p.ready ? '✅' : '⬜'} ${p.identity.name}${p.id === myId ? ' (you)' : ''}`;
    li.style.color = (p.identity.color as string) ?? 'inherit';
    ui.roster.appendChild(li);
  }
}
function renderResults(ranking: BuzzerResultEntry[]): void {
  if (ranking.length === 0) {
    ui.results.innerHTML = '';
    return;
  }
  const ol = document.createElement('ol');
  for (const r of ranking) {
    const name = roster.get(r.playerId)?.identity.name ?? r.playerId;
    const li = document.createElement('li');
    li.textContent = r.rank === 1 ? `🏆 ${name}` : `${name} (+${r.offsetMs.toFixed(1)}ms)`;
    ol.appendChild(li);
  }
  ui.results.innerHTML = '<strong>Results</strong>';
  ui.results.appendChild(ol);
}

// ---------------------------------------------------------------- join info + QR
fetch('/info')
  .then((r) => r.json())
  .then(async (info: { roomCode: string; lanUrl: string }) => {
    ui.roomCode.textContent = info.roomCode;
    try {
      ui.qr.src = await QRCode.toDataURL(info.lanUrl, { margin: 1, width: 160 });
      ui.qr.title = info.lanUrl;
    } catch {
      /* QR is best-effort */
    }
  })
  .catch(() => {
    ui.roomCode.textContent = '—';
  });
