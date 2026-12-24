const test = require('node:test');
const assert = require('node:assert/strict');
const { installModuleMocks, matchesModule } = require('./helpers/main-mocks');

// Covers src/UI/js/app/utils.ts: Wait, and Failed, which every request to the
// main process goes through to tell the operator why it did not work. (Safe and
// HandleNonFatalError, which it re-exports, are the renderer kit's, covered by
// the protocol's specs; here only that the escaper is the one the pages use.)
//
// Nothing here needs a DOM. Loaded from dist-test/ (the renderer, compiled to
// CommonJS), with the toasts replaced by a recorder.
const Notes = [];
const restore = installModuleMocks([
  {
    match: matchesModule('/lib/toasts'),
    value: { Notify: async (Message, Type) => Notes.push([Type, Message]) },
  },
]);
test.after(() => restore());

const { Failed, Safe, Wait } = require('../dist-test/UI/js/app/utils.js');

// --- Failed -----------------------------------------------------------------

test('a request that went through is not a failure and says nothing', () => {
  for (const Result of [[null, 'done'], [null], null, [undefined, 1], [''], '']) {
    Notes.length = 0;
    assert.equal(Failed(Result), false, JSON.stringify(Result));
    assert.deepEqual(Notes, []);
  }
});

test('a failed request is reported to the operator, in its own words', () => {
  assert.equal(Failed(['Failed to save the show file: the disk is full', null]), true);
  assert.equal(Failed('A scene needs a name'), true);
  assert.deepEqual(Notes.splice(0), [
    ['error', 'Failed to save the show file: the disk is full'],
    ['error', 'A scene needs a name'],
  ]);
});

// --- Safe ---------------------------------------------------------------------

test('Safe escapes what would break out of text or a quoted attribute', () => {
  assert.equal(Safe('<img src=x onerror=alert(1)>'), '&lt;img src=x onerror=alert(1)&gt;');
  assert.equal(Safe('"onmouseover="x'), '&quot;onmouseover=&quot;x');
  assert.equal(Safe(`it's & <b>`), 'it&#39;s &amp; &lt;b&gt;');
  assert.equal(Safe(null), '');
  assert.equal(Safe(undefined), '');
  assert.equal(Safe(12), '12');
});

// --- Wait -------------------------------------------------------------------

test('Wait resolves after the given delay', async () => {
  const Started = Date.now();
  assert.equal(await Wait(20), undefined);
  // Timers can fire a millisecond early on some platforms; allow for it.
  assert.ok(Date.now() - Started >= 15);
});
