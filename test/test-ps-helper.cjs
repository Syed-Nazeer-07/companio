'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { runPowerShell } = require('../electron/automation/psHelper.cjs');

test('PowerShell helper does not open a separate foreground console window', async () => {
  let invoked;
  const script = "Write-Output 'Companio'";
  const fakeSpawn = (command, args, options) => {
    invoked = { command, args, options };
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = () => {};
    process.nextTick(() => {
      child.stdout.write('Companio\n');
      child.emit('close', 0);
    });
    return child;
  };
  const output = await runPowerShell(script, 1000, fakeSpawn);
  assert.equal(output.stdout, 'Companio');
  assert.equal(invoked.command, 'powershell.exe');
  assert.equal(invoked.options.windowsHide, true);
  assert.ok(invoked.args.includes('-NoProfile'));
  assert.ok(!invoked.args.includes('Bypass'));
  const encodedIndex = invoked.args.indexOf('-EncodedCommand');
  assert.ok(encodedIndex >= 0);
  assert.equal(Buffer.from(invoked.args[encodedIndex + 1], 'base64').toString('utf16le'), script);
});

test('PowerShell failures are still reported, not converted to success', async () => {
  const fakeSpawn = () => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = () => {};
    process.nextTick(() => {
      child.stderr.write('Access denied');
      child.emit('close', 1);
    });
    return child;
  };
  await assert.rejects(runPowerShell('invalid', 1000, fakeSpawn), /Access denied/);
});

test('PowerShell helper caps stderr at 64 KB and replaces progress-only CLIXML errors cleanly', async () => {
  const bigSpawn = () => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = () => {};
    process.nextTick(() => {
      child.stderr.write('x'.repeat(100 * 1024));
      child.emit('close', 1);
    });
    return child;
  };
  await assert.rejects(runPowerShell('noop', 1000, bigSpawn), err => {
    assert.equal(err.message.length, 64 * 1024);
    return true;
  });

  const clixmlProgressSpawn = () => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = () => {};
    process.nextTick(() => {
      child.stderr.write('#< CLIXML\r\n<Objs Version="1.1.0.1"><Obj S="progress"><MS><S N="T">Preparing modules</S></MS></Obj></Objs>');
      child.emit('close', 1);
    });
    return child;
  };
  await assert.rejects(runPowerShell('noop', 1000, clixmlProgressSpawn), err => {
    assert.equal(err.message, 'PowerShell exited with code 1');
    return true;
  });

  const clixmlRealErrorSpawn = () => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = () => {};
    process.nextTick(() => {
      child.stderr.write('#< CLIXML\r\n<Objs><S S="Error">Real failure</S></Objs>');
      child.emit('close', 1);
    });
    return child;
  };
  await assert.rejects(runPowerShell('noop', 1000, clixmlRealErrorSpawn), /Real failure/);
});


test('UTF-8 window titles stay intact across multiple stdout chunks', async () => {
  const title=' தமிழ் — Notepad';
  const bytes=Buffer.from(title);
  const fakeSpawn=()=>{
    const child=new EventEmitter();
    child.stdout=new PassThrough(); child.stderr=new PassThrough(); child.kill=()=>{};
    process.nextTick(()=>{
      child.stdout.write(bytes.subarray(0,3)); child.stdout.write(bytes.subarray(3));
      child.emit('close',0);
    });
    return child;
  };
  assert.equal((await runPowerShell('test',1000,fakeSpawn)).stdout,title.trim());
});
