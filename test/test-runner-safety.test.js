'use strict';

const assert = require('assert');
const os = require('os');
const path = require('path');
const {
  assertTempPath,
  guardFileSystemDeletes,
  removeTempTree,
} = require('./temp-delete-guard');

const safe = path.join(os.tmpdir(), 'runner-safety-fixture');
assert.strictEqual(assertTempPath(safe), path.resolve(safe));
assert.throws(() => assertTempPath(process.cwd()), /outside os\.tmpdir/);

let removed = 0;
const fakeFs = { rmSync() { removed++; } };
guardFileSystemDeletes(fakeFs);
assert.throws(() => fakeFs.rmSync(process.cwd(), { recursive: true }), /outside os\.tmpdir/);
assert.strictEqual(removed, 0);
fakeFs.rmSync(safe, { recursive: true });
assert.strictEqual(removed, 1);
removeTempTree(fakeFs, safe);
assert.strictEqual(removed, 2);

console.log('test runner delete guard: 4 checks passed');
