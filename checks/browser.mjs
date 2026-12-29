import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import express from 'express';
import { chromium } from 'playwright-core';

const temp = await mkdtemp(path.join(tmpdir(), 'snowburst-browser-'));
const file = path.join(temp, 'scores.json');
let browser, api, site;
try {
  const app = express();
  app.use('/snowburst', express.static(path.join(temp, 'site')));
  app.use('/global', express.static(path.join(temp, 'global')));
  site = app.listen(0, '127.0.0.1');
  await once(site, 'listening');
  const pagesOrigin = `http://127.0.0.1:${site.address().port}`;
  const pagesUrl = pagesOrigin + '/snowburst/';
  api = spawn(process.execPath, ['server.js'], {
    env: { ...process.env, HOST: '127.0.0.1', PORT: '0', SCORE_FILE: file, LEADERBOARD_WEB_ORIGIN: pagesOrigin },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const startup = await Promise.race([
    once(api.stdout, 'data'),
    once(api, 'exit').then(([code]) => { throw new Error(`Server exited (${code})`); }),
  ]);
  const url = String(startup[0]).match(/http:\/\/[^\s]+/)[0];
  execFileSync('bash', ['deploy/build-pages.sh', path.join(temp, 'site')], {
    env: { ...process.env, LEADERBOARD_API_URL: '' },
  });
  execFileSync('bash', ['deploy/build-pages.sh', path.join(temp, 'global')], {
    env: { ...process.env, LEADERBOARD_API_URL: url + '/api/scores' },
  });

  browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const page = await browser.newPage({ viewport: { width: 390, height: 540 }, hasTouch: true, isMobile: true });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route(/\/api\/scores\?summary=1$/, route => route.abort(), { times: 1 });
  await page.goto(url + '/?debug');
  await page.locator('#loading').waitFor({ state: 'hidden' });
  await page.locator('#menu .board h3').filter({ hasText: 'Top runs on this device' }).waitFor();
  await page.getByRole('button', { name: 'Start run' }).click();
  for (const width of [560, 390, 320]) {
    await page.setViewportSize({ width, height: 540 });
    const controlsFit = await page.locator('#touch button').evaluateAll(buttons =>
      buttons.every(button => {
        const r = button.getBoundingClientRect();
        return r.width >= 44 && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight;
      }));
    assert.ok(controlsFit, `Controls overflow at ${width}px`);
  }
  await page.locator('[data-k="jump"]').tap();
  // Accelerate the frame clock while preserving every input and simulation tick.
  await page.evaluate(async () => {
    const { Clock } = await import('three');
    Clock.prototype.getDelta = () => 0.25;
    window.game.input.brake = true;
  });
  await page.locator('#over').waitFor({ state: 'visible', timeout: 90000 });
  const save = page.getByRole('button', { name: 'Save score' });
  await page.locator('#name').fill('Test Rider');
  await save.focus();
  await page.keyboard.press('Enter');
  await page.getByText('Saved — rank #1', { exact: true }).waitFor();
  const { scores, totals } = JSON.parse(await readFile(file, 'utf8'));
  assert.equal(scores[0].name, 'Test Rider');
  assert.ok(scores[0].distance > 0);
  assert.equal(totals.distanceTotal, scores[0].distance);
  assert.deepEqual(errors, []);
  console.log('Passed portrait controls, completed run, keyboard submission, server verification and persistence.');

  await page.goto(pagesOrigin + '/global/');
  await page.locator('#scores-menu').getByText('Test Rider').waitFor();
  await page.locator('#menu .board-averages').filter({ hasText: '1 verified run' }).waitFor();
  assert.equal(await page.locator('#menu .board h3').textContent(), 'Global leaderboard');

  await page.goto(pagesUrl + '?debug');
  await page.locator('#loading').waitFor({ state: 'hidden' });
  assert.equal(await page.locator('#menu .board h3').textContent(), 'Top runs on this device');
  await page.getByRole('button', { name: 'Start run' }).click();
  await page.evaluate(async () => {
    (await import('three')).Clock.prototype.getDelta = () => 0.25;
    window.game.player.x = 25;
    window.game.avalanche.x = 60;
  });
  await page.locator('#over').waitFor({ state: 'visible', timeout: 90000 });
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'snowburst.scores') {
        Storage.prototype.setItem = original;
        throw new Error('storage full');
      }
      return original.call(this, key, value);
    };
  });
  await save.click();
  await page.getByText('Could not save score (storage full)').waitFor();
  await save.click();
  await page.getByText('Saved on this device — rank #1').waitFor();
  console.log('Passed static deployment under a subpath and device storage failure/retry.');

  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      return type.startsWith('webgl') ? null : original.call(this, type, ...args);
    };
  });
  await page.goto(pagesUrl);
  await page.getByRole('alert').filter({ hasText: 'Could not start Snowburst' }).waitFor();
  assert.deepEqual(errors, []);
  console.log('Passed WebGL startup failure feedback.');
} finally {
  await browser?.close();
  if (site) await new Promise(resolve => site.close(resolve));
  if (api && api.exitCode === null) {
    const stopped = once(api, 'exit');
    api.kill();
    await stopped;
  }
  await rm(temp, { recursive: true, force: true });
}
