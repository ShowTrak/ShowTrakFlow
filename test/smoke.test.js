// The compiled output the other suites load is really there: a main-process
// module and a shared module, both with real behaviour. If the build layout
// changes, this fails first and says so.
const test = require('node:test');
const assert = require('node:assert/strict');

test('the build output loads', () => {
  const Show = require('../dist/common/show');
  assert.equal(Show.FormatDuration(65), '1:05');
  const Files = require('../dist/common/show-files');
  assert.equal(Files.WithShowFileExtension('Main'), 'Main.showtrakflow');
  const { Config } = require('../dist/Modules/Config');
  assert.equal(Config.Application.Name, 'ShowTrak Flow');
});
