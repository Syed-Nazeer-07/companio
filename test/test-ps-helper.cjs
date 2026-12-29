'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const {
  runPowerShell,
  runPowerShellOneShot,
  PowerShellWorkerPool,
  disposePowerShellWorkers
} = require('../electron/automation/psHelper.cjs');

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

function createFakeWorkerSpawn(handler) {
  let spawnCount = 0;
  const children = [];
  const spawnFn = () => {
    spawnCount++;
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.stdin = new PassThrough();
    child.killed = false;
    child.unref = () => {};
    child.ref = () => {};
    child.stdout.unref = () => {};
    child.stdout.ref = () => {};
    child.stderr.unref = () => {};
    child.stderr.ref = () => {};
    child.stdin.unref = () => {};
    child.stdin.ref = () => {};
    child.kill = () => {
      if (child.killed) return;
      child.killed = true;
      process.nextTick(() => child.emit('close', 0));
    };
    let buf = '';
    child.stdin.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      let nl;
      while ((nl = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        if (!line.trim()) continue;
        const req = JSON.parse(line);
        const script = Buffer.from(req.script, 'base64').toString('utf8');
        handler(req.id, script, (payload) => {
          if (child.killed) return;
          const b64 = Buffer.from(JSON.stringify({ id: req.id, ...payload }), 'utf8').toString('base64');
          child.stdout.write('__COMPANIO_RES__:' + b64 + '\n');
        }, child, spawnCount);
      }
    });
    children.push(child);
    return child;
  };
  return { spawnFn, getSpawnCount: () => spawnCount, children };
}

test('PowerShellWorkerPool reuses one worker sequentially and scales concurrently up to maxWorkers', async () => {
  const { spawnFn, getSpawnCount } = createFakeWorkerSpawn((id, script, reply) => {
    const delay = script.includes('SLOW') ? 40 : 5;
    setTimeout(() => reply({ ok: true, stdout: `ok:${script}`, stderr: '' }), delay);
  });
  const pool = new PowerShellWorkerPool({ maxWorkers: 2, spawnCommand: spawnFn });
  try {
    assert.equal((await pool.run('first')).stdout, 'ok:first');
    assert.equal((await pool.run('second')).stdout, 'ok:second');
    assert.equal(getSpawnCount(), 1, 'sequential calls should reuse the warm worker');

    const [a, b] = await Promise.all([pool.run('SLOW-1'), pool.run('SLOW-2')]);
    assert.equal(a.stdout, 'ok:SLOW-1');
    assert.equal(b.stdout, 'ok:SLOW-2');
    assert.equal(getSpawnCount(), 2, 'concurrent calls should use a second worker');
  } finally {
    pool.dispose();
  }
});

test('PowerShellWorkerPool kills timed-out worker and preserves errors cleanly', async () => {
  const { spawnFn, getSpawnCount, children } = createFakeWorkerSpawn((id, script, reply) => {
    if (script === 'HANG') return;
    if (script === 'FAIL') return reply({ ok: false, stdout: '', stderr: 'Boom' });
    reply({ ok: true, stdout: 'alive', stderr: '' });
  });
  const pool = new PowerShellWorkerPool({ maxWorkers: 2, spawnCommand: spawnFn });
  try {
    await assert.rejects(pool.run('FAIL'), /Boom/);
    assert.equal(getSpawnCount(), 1);
    await assert.rejects(pool.run('HANG', 30), /timed out/);
    assert.equal(children[0].killed, true);
    assert.equal((await pool.run('PING')).stdout, 'alive');
    assert.equal(getSpawnCount(), 2);
  } finally {
    pool.dispose();
  }
});

test('real Windows warm PowerShell worker reuses session, preserves long JSON, and handles repeated Add-Type', { skip: process.platform !== 'win32' }, async () => {
  try {
    const typeScript = `
if (-not ('CompanioWorkerProbe' -as [type])) {
  Add-Type -TypeDefinition 'public static class CompanioWorkerProbe { public static int Ping() { return 42; } }'
}
[CompanioWorkerProbe]::Ping()
`;
    const first = await runPowerShell(typeScript);
    const second = await runPowerShell(typeScript);
    assert.equal(first.stdout, '42');
    assert.equal(second.stdout, '42');

    const longJson = await runPowerShell(
      "@(1..400 | ForEach-Object { [pscustomobject]@{ Name = \"App $_\"; AppID = \"pkg.id.$_\" } }) | ConvertTo-Json -Compress"
    );
    assert.equal(longJson.stdout.includes('\n'), false, 'long single-line JSON must not wrap');
    assert.equal(JSON.parse(longJson.stdout).length, 400);

    const oneShot = await runPowerShellOneShot("Write-Output 'oneshot'");
    assert.equal(oneShot.stdout, 'oneshot');
  } finally {
    disposePowerShellWorkers();
  }
});
