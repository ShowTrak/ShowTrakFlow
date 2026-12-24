// Show files opened from the operating system (src/main/file-associations.ts).
// The mechanics (requests held for the renderer, Squirrel's registry hooks) are
// @showtrak/protocol/electron-main's, covered by the protocol's specs. What is
// Flow's own is the file type: a double-click on a .showtrakflow file, in
// any letter case, must reach this app, and Windows must register it under
// Flow's own ProgID so it never takes over ShowTrak Server's .ShowTrak files.
// (0.1 also called its files .ShowTrak, so a double-click on one of those goes to
// whichever app owns that extension; Flow opens them from Open Show File.)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const FA = require('../dist/main/file-associations');

test.beforeEach(() => FA.ResetShowFileRequestsForTests());

test('finds an existing .showtrakflow file on the command line, in any letter case', (t) => {
  const Dir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-assoc-'));
  t.after(() => fs.rmSync(Dir, { recursive: true, force: true }));
  const File = path.join(Dir, 'Main Stage.ShowTrakFlow');
  fs.writeFileSync(File, '');
  fs.writeFileSync(path.join(Dir, 'Server Show.ShowTrak'), '');
  assert.equal(FA.ShowFileFromArgv(['--squirrel-firstrun', File]), File);
  assert.equal(
    FA.ShowFileFromArgv(['Main Stage.ShowTrakFlow'], Dir),
    File,
    'relative to the cwd given'
  );
  assert.equal(FA.ShowFileFromArgv(['Server Show.ShowTrak'], Dir), null, "not Server's files");
});

test('Windows registers .showtrakflow as a ShowTrak Flow show file', () => {
  const Calls = [];
  const Action = FA.HandleSquirrelFileAssociations(['exe', '--squirrel-install', '0.2.0'], {
    Platform: 'win32',
    ExecPath: '/root/app-0.2.0/ShowTrak Flow.exe',
    Run: (Args) => (Calls.push(Args), { status: 0 }),
  });
  assert.equal(Action, 'register');
  const Classes = 'HKCU\\Software\\Classes';
  assert.ok(
    Calls.some((A) => A[1] === `${Classes}\\.showtrakflow` && A.includes('ShowTrak.FlowShowFile'))
  );
  assert.ok(
    Calls.some(
      (A) => A[1] === `${Classes}\\ShowTrak.FlowShowFile` && A.includes('ShowTrak Flow Show File')
    )
  );
});
