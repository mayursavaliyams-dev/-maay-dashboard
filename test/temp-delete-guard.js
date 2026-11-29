'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { fileURLToPath } = require('url');

const GUARDED = Symbol.for('expiry-friday-test-delete-guard');
let blockedNativeDeletes = 0;

function recordBlockedDelete(error) {
  blockedNativeDeletes++;
  console.error(error.message);
}

function isStrictChild(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative !== ''
    && relative !== '..'
    && !relative.startsWith(`..${path.sep}`)
    && !path.isAbsolute(relative);
}

function targetString(target) {
  if (typeof target === 'string') return target;
  if (Buffer.isBuffer(target)) return target.toString();
  if (target instanceof URL) return fileURLToPath(target);
  throw new TypeError('delete target must be a path string, Buffer, or file URL');
}

function assertTempPath(target) {
  const absolute = path.resolve(targetString(target));
  const tempRoot = path.resolve(os.tmpdir());
  if (!isStrictChild(tempRoot, absolute)) {
    throw new Error('test cleanup refused: target is outside os.tmpdir()');
  }

  const realTempRoot = fs.realpathSync(tempRoot);
  let existing = absolute;
  while (!fs.existsSync(existing)) {
    const parent = path.dirname(existing);
    if (parent === existing) throw new Error('test cleanup refused: no existing temp ancestor');
    existing = parent;
  }
  const realExisting = fs.realpathSync(existing);
  if (realExisting !== realTempRoot && !isStrictChild(realTempRoot, realExisting)) {
    throw new Error('test cleanup refused: target resolves outside os.tmpdir()');
  }
  return absolute;
}

function guardFileSystemDeletes(fileSystem) {
  if (!fileSystem || fileSystem[GUARDED]) return;
  Object.defineProperty(fileSystem, GUARDED, { value: true });

  for (const name of ['rmSync', 'rmdirSync', 'unlinkSync', 'rm', 'rmdir', 'unlink']) {
    const original = fileSystem[name];
    if (typeof original !== 'function') continue;
    fileSystem[name] = function guardedDelete(target, ...args) {
      try {
        assertTempPath(target);
      } catch (error) {
        if (fileSystem === fs) recordBlockedDelete(error);
        throw error;
      }
      return original.call(this, target, ...args);
    };
  }

  const promises = fileSystem.promises;
  if (!promises || promises[GUARDED]) return;
  Object.defineProperty(promises, GUARDED, { value: true });
  for (const name of ['rm', 'rmdir', 'unlink']) {
    const original = promises[name];
    if (typeof original !== 'function') continue;
    promises[name] = function guardedPromiseDelete(target, ...args) {
      try {
        assertTempPath(target);
      } catch (error) {
        if (fileSystem === fs) recordBlockedDelete(error);
        throw error;
      }
      return original.call(this, target, ...args);
    };
  }
}

function removeTempTree(fileSystem, target) {
  assertTempPath(target);
  fileSystem.rmSync(target, { recursive: true, force: true });
}

guardFileSystemDeletes(fs);
process.once('exit', () => {
  if (blockedNativeDeletes > 0) {
    console.error(`FAIL — ${blockedNativeDeletes} deletion(s) outside os.tmpdir() were blocked`);
    process.exitCode = 1;
  }
});

module.exports = { assertTempPath, guardFileSystemDeletes, removeTempTree };
