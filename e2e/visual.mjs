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

  // ---- Mobile client: dynamic canvas layout, just the canvas + the buzzer ----
  // A phone-sized context joins as a third player and we assert the responsive
  // layout: the sidebar is hidden, the buzzer is visible, and the canvas fills
  // (nearly) the full viewport width instead of being squeezed into a sliver.
  const ctxM = await browser.newContext({
    viewport: { width: 390, height: 844 }, // iPhone-ish portrait
    deviceScaleFactor: 3,
    isMobile: true,
  });
  await ctxM.addInitScript(() => localStorage.setItem('dp-name', 'Mobi'));
  const m = await ctxM.newPage();
  const errM = [];
  m.on('console', (e) => e.type() === 'error' && errM.push(e.text()));
  m.on('pageerror', (e) => errM.push(String(e)));
  await m.goto(APP);
  await m.waitForSelector('#status.ok', { timeout: 10000 });

  const asideHidden = await m.locator('aside').evaluate(
    (el) => getComputedStyle(el).display === 'none',
  );
  const buzzVisible = await m.locator('#buzzBtn').isVisible();
  const canvasBox = await m.locator('#overlay').boundingBox();
  const vw = m.viewportSize().width;
  const canvasFillsWidth = canvasBox.width >= vw * 0.95; // not a squeezed sliver
  const goodAspect = canvasBox.width > 0 && canvasBox.height > 0;
  // The buzzer must sit fully inside the visible viewport — the bug was that it
  // was pushed below the fold with no way to scroll to it.
  const buzzBox = await m.locator('#buzzBtn').boundingBox();
  const vh = m.viewportSize().height;
  const buzzReachable = buzzBox.y >= 0 && buzzBox.y + buzzBox.height <= vh + 1;
  // The round is closed at first, so the buzzer is disabled (a buzz wouldn't count).
  const buzzDisabledBeforeRound = await m.locator('#buzzBtn').isDisabled();
  await m.screenshot({ path: `${SHOTS}/6-mobile-layout.png` });

  if (!asideHidden) throw new Error('mobile: sidebar should be hidden');
  if (!buzzVisible) throw new Error('mobile: buzzer should be visible');
  if (!canvasFillsWidth)
    throw new Error(`mobile: canvas only ${canvasBox.width}px of ${vw}px wide (squeezed)`);
  if (!goodAspect) throw new Error('mobile: canvas has zero dimension');
  if (!buzzReachable)
    throw new Error(`mobile: buzzer off-screen (y=${buzzBox.y} h=${buzzBox.height} vh=${vh})`);
  if (!buzzDisabledBeforeRound) throw new Error('mobile: buzzer should be disabled before a round');

  // A fresh round: the mobile player buzzes (proving the button is reachable +
  // clickable) and Bob buzzes too, so the buzz-order panel lists multiple parties.
  await a.click('#newRoundBtn');
  await m.waitForFunction(() => !document.querySelector('#buzzBtn').disabled, null, { timeout: 5000 });
  await b.waitForFunction(() => !document.querySelector('#buzzBtn').disabled, null, { timeout: 5000 });
  await m.click('#buzzBtn');
  await b.click('#buzzBtn');
  // The results panel is an overlay that must be visible on the phone (not in the
  // hidden sidebar).
  await m.waitForSelector('#results:not([hidden]) ol li', { timeout: 5000 });
  const mobileBuzzCount = await m.locator('#results ol li').count();
  await m.screenshot({ path: `${SHOTS}/7-mobile-buzz-order.png` });
  if (mobileBuzzCount < 2)
    throw new Error(`mobile: expected >= 2 buzzers in the order, got ${mobileBuzzCount}`);

  const results = (await a.locator('#results').innerText()).replace(/\n/g, ' | ');
  const clockA = await a.locator('#clock').innerText();
  const rosterA = await a.locator('#roster').innerText();

  console.log('--- VISUAL RESULTS ---');
  console.log('clock(A):', clockA);
  console.log('roster(A):', rosterA.replace(/\n/g, ', '));
  console.log('buzzer results(A):', results);
  console.log('console errors A:', errA.length ? errA : 'none');
  console.log('console errors B:', errB.length ? errB : 'none');
  console.log('console errors M:', errM.length ? errM : 'none');
  console.log(
    `mobile layout: aside hidden=${asideHidden}, buzzer visible=${buzzVisible}, ` +
      `reachable=${buzzReachable}, disabled-pre-round=${buzzDisabledBeforeRound}, ` +
      `canvas=${Math.round(canvasBox.width)}x${Math.round(canvasBox.height)} (vw=${vw})`,
  );
  console.log('mobile buzz order shows', mobileBuzzCount, 'players');
  console.log('screenshots in', SHOTS);
  console.log('VISUAL OK');
} finally {
  await browser.close();
}
