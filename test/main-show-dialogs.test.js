// src/main/show-dialogs.ts: the Open and Save pickers for show files. The
// filter decides which files an operator can pick at all, so 0.1's files (named
// .ShowTrak) must be in the Open one, and the Save one must never offer that
// name. The folder last used is remembered in the Storage folder.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { installModuleMocks, matchesModule } = require('./helpers/main-mocks');
const { TempDir } = require('./helpers/data-helpers');

const State = { Storage: '', Asked: [], Open: null, Save: null };

const Restore = installModuleMocks([
  {
    match: matchesModule('electron/main'),
    value: {
      dialog: {
        showOpenDialog: async (...Args) => {
          State.Asked.push(Args.at(-1));
          return State.Open;
        },
        showSaveDialog: async (...Args) => {
          State.Asked.push(Args.at(-1));
          return State.Save;
        },
      },
    },
  },
  {
    match: matchesModule('/Modules/AppData'),
    value: { Manager: { GetStorageDirectory: () => State.Storage } },
  },
  {
    match: matchesModule('./app-window'),
    value: { hasMainWindow: () => false, getMainWindow: () => null },
  },
]);
const { PickShowFileToOpen, PickShowFileToSave } = require('../dist/main/show-dialogs');
test.after(Restore);

function Setup(t) {
  const Temp = TempDir();
  t.after(() => Temp.cleanup());
  Object.assign(State, { Storage: Temp.Dir, Asked: [], Open: null, Save: null });
  return Temp.Dir;
}

test('a show file from 0.1 can be picked to open, beside the new ones', async (t) => {
  const Dir = Setup(t);
  const Old = path.join(Dir, 'Old.ShowTrak');
  State.Open = { canceled: false, filePaths: [Old] };
  assert.equal(await PickShowFileToOpen('Open Show File'), Old);
  assert.deepEqual(
    State.Asked[0].filters.map((Filter) => Filter.extensions),
    [['showtrakflow', 'ShowTrak']]
  );
});

test('a show is only ever saved under the new extension', async (t) => {
  const Dir = Setup(t);
  State.Save = { canceled: false, filePath: path.join(Dir, 'Main') };
  assert.equal(
    await PickShowFileToSave('Save Show File', 'Main'),
    path.join(Dir, 'Main.showtrakflow')
  );
  assert.deepEqual(State.Asked[0].filters[0].extensions, ['showtrakflow']);
  assert.equal(path.basename(State.Asked[0].defaultPath), 'Main.showtrakflow');
});

test('cancelling picks nothing and leaves the remembered folder alone', async (t) => {
  const Dir = Setup(t);
  State.Open = { canceled: true, filePaths: [] };
  State.Save = { canceled: true, filePath: '' };
  assert.equal(await PickShowFileToOpen('Open Show File'), null);
  assert.equal(await PickShowFileToSave('Save Show File'), null);
  assert.deepEqual(fs.readdirSync(Dir), []);
});

test('the pickers reopen in the folder last used, while it exists', async (t) => {
  const Dir = Setup(t);
  const Shows = path.join(Dir, 'Shows');
  fs.mkdirSync(Shows);
  State.Open = { canceled: false, filePaths: [path.join(Shows, 'A.showtrakflow')] };
  await PickShowFileToOpen('Open Show File');
  await PickShowFileToOpen('Open Show File');
  assert.equal(State.Asked[0].defaultPath, undefined);
  assert.equal(State.Asked[1].defaultPath, Shows);
  fs.rmdirSync(Shows);
  await PickShowFileToOpen('Open Show File');
  assert.equal(State.Asked[2].defaultPath, undefined);
});
