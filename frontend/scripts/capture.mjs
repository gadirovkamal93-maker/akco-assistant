// Captures every AKCO state on desktop / tablet / mobile and writes a QA report.
// Usage (from frontend/): npm run build && npm run shots
//        AKCO_URL=http://127.0.0.1:4173/ npm run shots   (use an already running server)
//
// Raw output is written to ../docs/screenshots/*.png + report.json. The PNGs are
// git-ignored; the committed previews in docs/screenshots are WebP copies.
import { chromium } from 'playwright-core';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = resolve(root, '..');
const shotsDir = resolve(repoRoot, 'docs/screenshots');
await mkdir(shotsDir, { recursive: true });

const browserCandidates = [
  process.env.AKCO_BROWSER,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean);
const executablePath = browserCandidates.find((p) => existsSync(p));

let server = null;
let baseUrl = process.env.AKCO_URL;
if (!baseUrl) {
  const { preview } = await import('vite');
  server = await preview({
    root,
    preview: { host: '127.0.0.1', port: 4173, strictPort: false },
    logLevel: 'warn',
  });
  baseUrl = server.resolvedUrls?.local?.[0] ?? 'http://127.0.0.1:4173/';
}
if (!baseUrl.endsWith('/')) baseUrl += '/';
console.log(`AKCO capture → ${baseUrl}`);

const launchArgs = [
  '--use-angle=swiftshader',
  '--enable-unsafe-swiftshader',
  '--ignore-gpu-blocklist',
  '--hide-scrollbars',
  '--force-color-profile=srgb',
  '--disable-features=Translate,BackForwardCache',
];

const browser = await chromium.launch({ executablePath, headless: true, args: launchArgs });
const browserVersion = browser.version();

const report = {
  generatedAt: new Date().toISOString(),
  baseUrl,
  browser: { executablePath: executablePath ?? '(playwright bundled)', version: browserVersion },
  webgl: null,
  diagnostics: {},
  checks: {},
  states: {},
  screenshots: [],
  consoleWarnings: [],
  consoleErrors: [],
  pageErrors: [],
};

const shot = async (page, name) => {
  const file = resolve(shotsDir, name);
  await page.screenshot({ path: file, fullPage: false });
  report.screenshots.push(relative(repoRoot, file).replaceAll('\\', '/'));
  console.log(`  ✓ ${name}`);
};

/**
 * Waits for N animation frames. On software WebGL (headless CI) a frame can take
 * >100 ms, so the scene's dt is clamped and wall-clock timeouts are not enough
 * for the damped state transitions to settle. Frame-counting is deterministic.
 */
const settle = (page, frames = 34) =>
  page.evaluate(
    (n) =>
      new Promise((resolve) => {
        let i = 0;
        const step = () => {
          if (++i >= n) resolve();
          else requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
    frames,
  );

const setState = async (page, id, frames = 34) => {
  await page.evaluate((s) => window.AKCO?.setState(s), id);
  await settle(page, frames);
  await page.waitForTimeout(160);
};

async function openPage(label, viewport, options = {}) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: options.dsf ?? 1,
    hasTouch: options.touch ?? false,
    isMobile: false,
    locale: 'ru-RU',
    colorScheme: 'dark',
    reducedMotion: options.reducedMotion ?? 'no-preference',
  });
  const page = await context.newPage();
  page.on('console', (msg) => {
    const text = `[${label}] ${msg.text()}`;
    if (msg.type() === 'error') report.consoleErrors.push(text);
    if (msg.type() === 'warning') report.consoleWarnings.push(text);
  });
  page.on('pageerror', (err) => report.pageErrors.push(`[${label}] ${err.message}`));
  // `?demo=1` disables the WebSocket bridge so screenshot QA stays deterministic
  // and does not log connection errors when the Agent Core is not running.
  const targetUrl = `${baseUrl}${baseUrl.includes('?') ? '&' : '?'}demo=1`;
  await page.goto(targetUrl, { waitUntil: 'load' });
  await page.waitForSelector('html[data-ready="true"]', { timeout: 25000 });
  await settle(page, 10);
  await page.waitForTimeout(900);
  return { context, page };
}

async function readState(page) {
  return page.evaluate(() => window.AKCO?.getState() ?? null);
}

try {
  // ── Desktop ──────────────────────────────────────────────────────────────
  console.log('Desktop 1440×900');
  const desktop = await openPage('desktop', { width: 1440, height: 900 }, { dsf: 1 });
  const d = desktop.page;

  report.webgl = await d.evaluate(() => {
    const canvas = document.querySelector('#scene canvas');
    const gl = canvas?.getContext('webgl2') ?? canvas?.getContext('webgl');
    if (!gl) return { ok: false };
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return {
      ok: true,
      version: gl.getParameter(gl.VERSION),
      vendor: ext ? gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
      renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
      canvas: [canvas.width, canvas.height],
    };
  });
  report.diagnostics.desktop = await d.evaluate(() => window.AKCO?.getDiagnostics() ?? null);

  await shot(d, 'desktop-01-idle.png');

  for (const state of ['listening', 'thinking', 'working', 'response', 'error', 'sleep']) {
    if (state === 'listening') await d.mouse.move(1040, 430);
    else await d.mouse.move(720, 450);
    await setState(d, state, 36);
    await shot(d, `desktop-${state}.png`);
    report.states[`desktop:${state}`] = await readState(d);
  }

  // Rail closed on desktop
  await setState(d, 'idle', 36);
  await d.click('[data-rail-toggle]');
  await settle(d, 6);
  await d.waitForTimeout(750);
  await shot(d, 'desktop-rail-closed.png');
  await d.click('[data-rail-toggle]');
  await settle(d, 6);
  await d.waitForTimeout(750);

  // Demo pipeline: typed request → thinking → working → response
  // The demo pipeline is wall-clock based (1.35 s per phase). Register the phase
  // watchers BEFORE submitting so a slow software-rendered screenshot can never
  // make us miss the short `working` window.
  await d.click('[data-input]');
  await d.fill('[data-input]', 'Напомни, что я обещал отправить до пятницы');
  const phaseOpts = { polling: 40, timeout: 30000 };
  const workingSeen = d.waitForFunction(() => window.AKCO?.getState() === 'working', null, phaseOpts);
  const responseSeen = d.waitForFunction(() => window.AKCO?.getState() === 'response', null, phaseOpts);
  await d.press('[data-input]', 'Enter');
  await d.waitForTimeout(380);
  await shot(d, 'desktop-demo-01-thinking.png');
  await workingSeen;
  await shot(d, 'desktop-demo-02-working.png');
  await responseSeen;
  await settle(d, 8);
  await d.waitForTimeout(200);
  await shot(d, 'desktop-demo-03-response.png');
  report.checks.demoFlow = {
    finalState: await readState(d),
    replyVisible: await d.locator('[data-reply]').evaluate((el) => el.classList.contains('is-visible')),
    replyText: (await d.locator('[data-reply-text]').textContent())?.trim() ?? '',
  };

  // Keyboard + API checks
  const check = async (name, fn) => {
    try {
      report.checks[name] = await fn();
    } catch (err) {
      report.checks[name] = { error: String(err) };
    }
  };

  await check('escapeClosesReplyAndReturnsIdle', async () => {
    await d.keyboard.press('Escape');
    await d.waitForTimeout(250);
    return { state: await readState(d) };
  });
  await check('keyboardDigitsAndModes', async () => {
    const out = {};
    for (const [key, expected] of [
      ['1', 'idle'],
      ['2', 'listening'],
      ['3', 'thinking'],
      ['4', 'error'],
      ['5', 'response'],
      ['w', 'working'],
      ['0', 'sleep'],
    ]) {
      await d.keyboard.press(key);
      await d.waitForTimeout(140);
      out[key] = { expected, actual: await readState(d) };
    }
    return out;
  });
  await check('bracketCycling', async () => {
    await d.keyboard.press('1');
    await d.keyboard.press(']');
    await d.waitForTimeout(140);
    const afterBracket = await readState(d);
    await d.keyboard.press('[');
    await d.waitForTimeout(140);
    return { afterBracket, afterBack: await readState(d) };
  });
  await check('apiRejectsUnknownState', async () => {
    return await d.evaluate(() => ({
      result: window.AKCO?.setState('nope'),
      state: window.AKCO?.getState(),
      version: window.AKCO?.version,
    }));
  });
  await check('apiPushAudioLevelNoThrow', async () => {
    return await d.evaluate(() => {
      window.AKCO?.setState('listening');
      window.AKCO?.pushAudioLevel(0.9);
      window.AKCO?.pushAudioLevel(Number.NaN);
      return { state: window.AKCO?.getState() };
    });
  });
  await check('micStartsAndStopsListening', async () => {
    await d.keyboard.press('0');
    await d.waitForTimeout(150);
    await d.click('[data-mic]');
    await d.waitForTimeout(250);
    const listening = await readState(d);
    await d.click('[data-mic]');
    await d.waitForTimeout(350);
    const afterStop = await readState(d);
    await d.keyboard.press('Escape');
    await d.waitForTimeout(250);
    const afterEscape = await readState(d);
    return { listening, afterStop, afterEscape };
  });
  await check('sleepButtonToggles', async () => {
    await d.keyboard.press('1');
    await d.waitForTimeout(150);
    await d.click('[data-sleep-toggle]');
    await d.waitForTimeout(150);
    const asleep = await readState(d);
    await d.click('[data-sleep-toggle]');
    await d.waitForTimeout(150);
    return { asleep, awake: await readState(d) };
  });
  await check('railLensTracksActiveState', async () => {
    await d.keyboard.press('4');
    await settle(d, 8);
    await d.waitForTimeout(900);
    return await d.evaluate(() => {
      const rail = document.querySelector('[data-rail]');
      const lens = document.querySelector('[data-lens]');
      const active = document.querySelector('.rail-item.is-active');
      if (!rail || !lens || !active) return { ok: false };
      const rr = rail.getBoundingClientRect();
      const lr = lens.getBoundingClientRect();
      const ar = active.getBoundingClientRect();
      return {
        activeState: active.getAttribute('data-state'),
        lensTop: Math.round(lr.top - rr.top),
        activeTop: Math.round(ar.top - rr.top),
        lensHeight: Math.round(lr.height),
        activeHeight: Math.round(ar.height),
        lensOpacity: getComputedStyle(lens).opacity,
      };
    });
  });
  await check('hapticsBridge', async () => {
    return await d.evaluate(() => {
      const calls = [];
      window.AKCO_NATIVE = {
        haptic(kind, pattern) {
          calls.push({ kind, pattern: [...pattern] });
        },
      };
      window.AKCO.fireHaptic('success');
      const withNative = window.AKCO.getDiagnostics().lastHaptic;
      delete window.AKCO_NATIVE;
      window.AKCO.fireHaptic('error');
      const withoutNative = window.AKCO.getDiagnostics().lastHaptic;
      return { calls, withNative, withoutNative, supported: window.AKCO.getDiagnostics().hapticsSupported };
    });
  });
  await check('focusAndReducedMotionLive', async () => {
    await d.keyboard.press('1');
    await d.waitForTimeout(200);
    await d.focus('[data-input]');
    const focused = await d.evaluate(() => document.activeElement?.hasAttribute('data-input') ?? false);
    await d.emulateMedia({ reducedMotion: 'reduce' });
    await d.waitForTimeout(200);
    const reduced = await d.evaluate(() => window.AKCO.getDiagnostics().reducedMotion);
    await d.emulateMedia({ reducedMotion: 'no-preference' });
    await d.waitForTimeout(150);
    return { focused, reduced };
  });
  await d.keyboard.press('1');
  await d.keyboard.press('Escape');
  report.diagnostics.desktopFinal = await d.evaluate(() => window.AKCO?.getDiagnostics() ?? null);
  await desktop.context.close();

  // ── Mobile ───────────────────────────────────────────────────────────────
  console.log('Mobile 390×844 @2x');
  const mobile = await openPage('mobile', { width: 390, height: 844 }, { dsf: 2, touch: true });
  const m = mobile.page;
  await shot(m, 'mobile-01-idle.png');

  await m.click('[data-rail-toggle]');
  await settle(m, 6);
  await m.waitForTimeout(850);
  await shot(m, 'mobile-rail-open.png');
  await m.click('[data-rail-toggle]');
  await settle(m, 6);
  await m.waitForTimeout(700);

  for (const state of ['listening', 'thinking', 'working', 'response', 'error', 'sleep']) {
    await setState(m, state, 36);
    await shot(m, `mobile-${state}.png`);
  }

  // Mobile demo flow (keyboard submit simulates the send button)
  await setState(m, 'idle', 36);
  await m.click('[data-input]');
  await m.fill('[data-input]', 'Составь план на неделю');
  await m.press('[data-input]', 'Enter');
  await m.waitForFunction(() => window.AKCO?.getState() === 'response', null, { timeout: 20000 });
  await settle(m, 7);
  await m.waitForTimeout(300);
  await shot(m, 'mobile-demo-response.png');
  report.checks.mobileDemoFlow = {
    finalState: await readState(m),
    replyText: (await m.locator('[data-reply-text]').textContent())?.trim() ?? '',
    overflowX: await m.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1),
  };
  report.diagnostics.mobile = await m.evaluate(() => window.AKCO?.getDiagnostics() ?? null);

  // Rail selection on mobile should close the overlay and switch state
  await m.keyboard.press('Escape');
  await m.waitForTimeout(350);
  await m.click('[data-rail-toggle]');
  await m.waitForTimeout(600);
  await m.click('.rail-item[data-state="thinking"]');
  await m.waitForTimeout(400);
  report.checks.mobileRailSelection = {
    state: await readState(m),
    railOpen: await m.evaluate(() => document.querySelector('[data-app]')?.classList.contains('rail-open')),
  };
  await mobile.context.close();

  // ── Tablet ───────────────────────────────────────────────────────────────
  console.log('Tablet 834×1112');
  const tablet = await openPage('tablet', { width: 834, height: 1112 }, { dsf: 1 });
  const t = tablet.page;
  await shot(t, 'tablet-idle.png');
  await setState(t, 'thinking', 36);
  await shot(t, 'tablet-thinking.png');
  await setState(t, 'response', 36);
  await shot(t, 'tablet-response.png');
  await tablet.context.close();

  // ── Reduced motion ───────────────────────────────────────────────────────
  console.log('Reduced motion 1440×900');
  const reduced = await openPage('reduced', { width: 1440, height: 900 }, { reducedMotion: 'reduce' });
  await setState(reduced.page, 'thinking', 36);
  await shot(reduced.page, 'desktop-reduced-motion-thinking.png');
  report.checks.reducedMotionContext = await reduced.page.evaluate(() =>
    window.AKCO?.getDiagnostics() ?? null,
  );
  await reduced.context.close();
} finally {
  await browser.close();
  if (server) await server.close();
}

await writeFile(resolve(shotsDir, 'report.json'), JSON.stringify(report, null, 2), 'utf8');

console.log('\nSummary');
console.log(JSON.stringify({
  webgl: report.webgl,
  checks: report.checks,
  consoleWarnings: report.consoleWarnings.length,
  consoleErrors: report.consoleErrors,
  pageErrors: report.pageErrors,
  screenshots: report.screenshots.length,
}, null, 2));

if (report.consoleErrors.length || report.pageErrors.length) {
  console.error('\nCapture finished with console/page errors.');
  process.exitCode = 1;
}
