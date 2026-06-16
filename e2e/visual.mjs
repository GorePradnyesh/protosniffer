// Visual + cross-client driver for the Drawing Party app.
// Assumes a host is already serving at $APP (default http://localhost:8080).
// Run: node e2e/visual.mjs   (host must be up: `npm run host`)
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

const APP = process.env.APP ?? 'http://localhost:8080/';
const SHOTS = 'e2e/shots';
mkdirSync(SHOTS, { recursive: true });

const px = (box, [fx, fy]) => ({ x: box.x + box.width * fx, y: box.y + box.height * fy });

async function drawStroke(page, box, pts) {
  const start = px(box, pts[0]);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  for (const p of pts.slice(1)) {
    const q = px(box, p);
    await page.mouse.move(q.x, q.y, { steps: 12 });
  }
  await page.mouse.up();
}

const browser = await chromium.launch({ headless: true });
try {
  const ctxA = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const ctxB = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await ctxA.addInitScript(() => localStorage.setItem('dp-name', 'Alice'));
  await ctxB.addInitScript(() => localStorage.setItem('dp-name', 'Bob'));
  const a = await ctxA.newPage();
  const b = await ctxB.newPage();
  const errA = [];
  const errB = [];
  a.on('console', (m) => m.type() === 'error' && errA.push(m.text()));
  b.on('console', (m) => m.type() === 'error' && errB.push(m.text()));
  a.on('pageerror', (e) => errA.push(String(e)));
  b.on('pageerror', (e) => errB.push(String(e)));

  await a.goto(APP);
  await b.goto(APP);

  // Both clients connect + appear in each other's roster.
  await a.waitForSelector('#status.ok', { timeout: 10000 });
  await b.waitForSelector('#status.ok', { timeout: 10000 });
  await a.waitForFunction(() => document.querySelectorAll('#roster li').length >= 2, null, {
    timeout: 10000,
  });
  await a.waitForSelector('#qr[src^="data:image"]', { timeout: 5000 }); // QR rendered
  await a.screenshot({ path: `${SHOTS}/1-a-lobby.png` });

  // Alice draws a shape; strokes are reliable -> must appear on Bob's board too.
  const box = await a.locator('#overlay').boundingBox();
  await drawStroke(a, box, [
    [0.3, 0.35], [0.45, 0.25], [0.6, 0.4], [0.5, 0.6], [0.32, 0.55], [0.3, 0.35],
  ]);
  await drawStroke(a, box, [[0.62, 0.3], [0.78, 0.45], [0.66, 0.62]]);
  // Park Alice's cursor so Bob renders her live pointer.
  await a.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.4);

  await b.waitForTimeout(700);
  await a.screenshot({ path: `${SHOTS}/2-a-drawing.png` });
  await b.screenshot({ path: `${SHOTS}/3-b-sees-drawing.png` });

  // Bob also draws, so Alice sees cross-client strokes the other direction.
  const boxB = await b.locator('#overlay').boundingBox();
  await drawStroke(b, boxB, [[0.2, 0.7], [0.4, 0.8], [0.6, 0.72]]);
  await a.waitForTimeout(500);

  // Buzzer round: Alice starts it; both buzz.
  await a.click('#newRoundBtn');
  await a.waitForFunction(() => !document.querySelector('#buzzBtn').disabled, null, { timeout: 5000 });
  await b.waitForFunction(() => !document.querySelector('#buzzBtn').disabled, null, { timeout: 5000 });
  await b.click('#buzzBtn'); // Bob taps first in wall-clock
  await a.click('#buzzBtn');
  await a.waitForSelector('#results ol li', { timeout: 5000 });
  await b.waitForSelector('#results ol li', { timeout: 5000 });
  await a.screenshot({ path: `${SHOTS}/4-a-results.png` });
  await b.screenshot({ path: `${SHOTS}/5-b-results.png` });

  const results = (await a.locator('#results').innerText()).replace(/\n/g, ' | ');
  const clockA = await a.locator('#clock').innerText();
  const rosterA = await a.locator('#roster').innerText();

  console.log('--- VISUAL RESULTS ---');
  console.log('clock(A):', clockA);
  console.log('roster(A):', rosterA.replace(/\n/g, ', '));
  console.log('buzzer results(A):', results);
  console.log('console errors A:', errA.length ? errA : 'none');
  console.log('console errors B:', errB.length ? errB : 'none');
  console.log('screenshots in', SHOTS);
  console.log('VISUAL OK');
} finally {
  await browser.close();
}
