// Two people, two separate browsers, one server. Discord's own screen is the only part that is imitated.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { startServer } from '../harness.mjs';

const require = createRequire(import.meta.url), playwright = require('playwright'), { chromium } = playwright;
export const devices = playwright.devices;
export const shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
export const server = await startServer({ site: 'dist-test/site' }), browser = await chromium.launch({ env: { ...process.env, LC_ALL: 'C.UTF-8' } }); // without it Chromium drops Japanese download names
export const problems = [];
let passed = 0, failed = 0;
export async function step(name, fn) {
  if (failed >= 3) return; // later steps build on earlier ones
  try { await fn(); passed++; console.log(`ok   ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}\n     ${String(e.stack ?? e).split('\n').slice(0, 6).join('\n     ')}`); }
}
export async function person(who, options = {}) {
  const context = await browser.newContext({ viewport: { width: 1360, height: 820 }, acceptDownloads: true, ...options });
  context.setDefaultTimeout(8000);
  await context.route('https://discord.com/**', route => route.abort());
  // Stands in for Discord's permission screen: takes the address the server would send people to and comes straight back.
  await context.route('**/auth/login**', async route => {
    const res = await route.fetch({ maxRedirects: 0 }), to = new URL(res.headers().location);
    assert.deepEqual([to.origin + to.pathname, to.searchParams.get('scope')], ['https://discord.com/oauth2/authorize', 'identify guilds.members.read']);
    const back = `${to.searchParams.get('redirect_uri')}?code=${who}&state=${encodeURIComponent(to.searchParams.get('state'))}`;
    await route.fulfill({ status: 200, contentType: 'text/html', headers: { 'set-cookie': res.headers()['set-cookie'] }, body: `<script>location.replace(${JSON.stringify(back)})</script>` });
  });
  const page = await context.newPage();
  page.on('pageerror', e => problems.push(`${who}: ${e.stack}`));
  page.on('console', m => m.type() === 'error' && !/status of (401|403|404|409)/.test(m.text()) && problems.push(`${who}: ${m.text()}`));
  return { who, context, page };
}
export const ready = page => page.waitForFunction(() => document.body.dataset.ready === '1');
export async function enter(p, path = '/') {
  await p.page.goto(server.origin + path);
  if (await p.page.getByRole('link', { name: 'Discordでログイン' }).count()) await p.page.getByRole('link', { name: 'Discordでログイン' }).click();
}
export const spot = (page, x, y) => page.evaluate(([x, y]) => { const v = window.__app.view, s = v.toScreen(x + 0.5, y + 0.5), r = v.canvas.getBoundingClientRect(); return [s.x + r.left, s.y + r.top]; }, [x, y]);
export const click = async (page, x, y, o) => page.mouse.click(...await spot(page, x, y), o);
export const items = page => page.evaluate(() => window.__app.editor.scene.items.map(({ id, ...i }) => i));
export const jump = async (page, text) => { await page.fill('#search', text); await page.press('#search', 'Enter'); };
export const tool = (page, id) => page.click(`[data-tool="${id}"]`);
export const press = (page, label) => page.locator('dialog[open]').last().getByRole('button', { name: label, exact: true }).click();
export const save = async page => { await page.click('#save'); await page.waitForFunction(() => document.getElementById('save-label').textContent === '保存済み'); };
export const menu = async (page, id) => { await page.click('#menu'); await page.click(`dialog[open] [data-id="${id}"]`); };
export const shot = async (page, name) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }); };
export async function drag(page, from, to, steps = 12) {
  const a = await spot(page, ...from), b = await spot(page, ...to);
  await page.mouse.move(...a);
  await page.mouse.down();
  await page.mouse.move(...b, { steps });
  await page.mouse.up();
}

export async function finish() {
  await browser.close();
  await server.stop();
  console.log(`${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
