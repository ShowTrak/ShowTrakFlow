// src/Modules/Utils/index.ts and src/Modules/Config: small shared helpers and
// the app's identity. The version in Config is what the About modal, the
// updater and the Web UI report, so it must be the one in package.json.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { Wait, CreateLoadOnce, SamePathKey, IsSamePath } = require('../dist/Modules/Utils');
const { Config } = require('../dist/Modules/Config');
const Constants = require('../dist/Modules/Config/constants');
const { DIST_ROOT } = require('../dist/Modules/Config/dist-root');
const Package = require('../package.json');

// --- Wait --------------------------------------------------------------------

test('Wait resolves after (not before) the given delay', async () => {
  const Start = performance.now();
  const Result = await Wait(25);
  assert.equal(Result, undefined);
  // Timer delays may round down by a millisecond; never by more.
  assert.ok(performance.now() - Start >= 24, `waited ${performance.now() - Start} ms`);
});

// --- CreateLoadOnce ----------------------------------------------------------

function Deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => ((resolve = res), (reject = rej)));
  return { promise, resolve, reject };
}

test('a load runs once, however many callers ask, and callers that arrive during it share it', async () => {
  let Runs = 0;
  const Gate = Deferred();
  const Once = CreateLoadOnce(async () => {
    Runs++;
    await Gate.promise;
  });
  assert.equal(Once.IsLoaded(), false);
  const Calls = [Once.Ensure(), Once.Ensure(), Once.Ensure()];
  Gate.resolve();
  await Promise.all(Calls);
  await Once.Ensure();
  assert.equal(Runs, 1);
  assert.equal(Once.IsLoaded(), true);
});

test('a load that fails is tried again by the next caller', async () => {
  let Runs = 0;
  const Once = CreateLoadOnce(async () => {
    Runs++;
    if (Runs === 1) throw new Error('disk busy');
  });
  await assert.rejects(Once.Ensure(), /disk busy/);
  assert.equal(Once.IsLoaded(), false);
  await Once.Ensure();
  assert.equal(Once.IsLoaded(), true);
  assert.equal(Runs, 2);
});

test('Reset makes the next call load afresh, after a load still running has settled', async () => {
  let Runs = 0;
  const Gate = Deferred();
  const Once = CreateLoadOnce(async () => {
    Runs++;
    if (Runs === 1) await Gate.promise;
  });
  const First = Once.Ensure();
  let Reset = false;
  const Resetting = Once.Reset().then(() => (Reset = true));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(Reset, false, 'Reset waits for the load in progress');
  Gate.resolve();
  await First;
  await Resetting;
  assert.equal(Once.IsLoaded(), false);
  await Once.Ensure();
  assert.equal(Runs, 2);
});

test('Reset waits out a load that is failing, without failing itself', async () => {
  const Gate = Deferred();
  const Once = CreateLoadOnce(() => Gate.promise);
  const Loading = Once.Ensure().catch((Err) => Err.message);
  const Resetting = Once.Reset();
  Gate.reject(new Error('nope'));
  assert.equal(await Loading, 'nope');
  await Resetting;
});

// --- Paths -------------------------------------------------------------------

test('two paths are the same file when they resolve alike', () => {
  const Dir = path.join(path.sep, 'shows');
  assert.equal(
    IsSamePath(path.join(Dir, 'a.showtrakflow'), path.join(Dir, 'x', '..', 'a.showtrakflow')),
    true
  );
  assert.equal(
    IsSamePath(path.join(Dir, 'a.showtrakflow'), path.join(Dir, 'b.showtrakflow')),
    false
  );
});

test('a missing path is never the same as anything, itself included', () => {
  assert.equal(IsSamePath(null, null), false);
  assert.equal(IsSamePath(path.join(path.sep, 'a'), null), false);
  assert.equal(IsSamePath(null, path.join(path.sep, 'a')), false);
});

test('paths differing only in letter case match everywhere but Linux, whose files tell them apart', () => {
  const Lower = path.join(path.sep, 'shows', 'main.showtrakflow');
  const Upper = path.join(path.sep, 'shows', 'MAIN.showtrakflow');
  assert.equal(IsSamePath(Lower, Upper), process.platform !== 'linux');
  assert.equal(SamePathKey(Lower) === SamePathKey(Upper), process.platform !== 'linux');
});

// --- Config ------------------------------------------------------------------

test('the app version is the one in package.json', () => {
  assert.equal(Config.Application.Version, Package.version);
  assert.match(Config.Application.Version, /^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/);
  assert.equal(Config.Application.Name, 'ShowTrak Flow');
  assert.equal(Package.productName, Config.Application.Name);
});

test('the shared constants are sane', () => {
  assert.equal(Constants.DEFAULT_OSC_PORT, 3333);
  assert.equal(Constants.DEFAULT_WEBUI_PORT, 4400);
  assert.notEqual(Constants.DEFAULT_OSC_PORT, Constants.DEFAULT_WEBUI_PORT);
  // ShowTrak Server's Web UI is on 3000 and Timers' on 4300: all three share a machine.
  assert.ok(![3000, 4300].includes(Constants.DEFAULT_WEBUI_PORT));
  assert.ok(Constants.PRELOADER_MIN_DISPLAY_MS > 0);
  assert.ok(Constants.MAIN_WINDOW_READY_TIMEOUT_MS > Constants.PRELOADER_SHOW_DELAY_MS);
  for (const Url of [Constants.DISCORD_INVITE_URL, Constants.WEBSITE_URL, Constants.GITHUB_URL]) {
    assert.match(Url, /^https:\/\//);
  }
  assert.equal(Constants.RELEASE_OWNER, 'ShowTrak');
  assert.equal(Constants.RELEASE_REPO, 'ShowTrakFlow');
  assert.ok(Constants.GITHUB_URL.endsWith(`/${Constants.RELEASE_OWNER}/${Constants.RELEASE_REPO}`));
});

test('DIST_ROOT is the dist folder in the per-module build the tests load', () => {
  assert.equal(DIST_ROOT, path.join(__dirname, '..', 'dist'));
});
