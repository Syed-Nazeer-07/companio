'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { RELEASE_API, parseVersion, compareVersions, chooseRelease, readMetadata, ReleaseUpdateChecker } = require('../electron/automation/releaseUpdateChecker.cjs');

const digest = 'a'.repeat(64);
const root = 'https://github.com/Syed-Nazeer-07/companio/releases';
function release(version, arch = 'arm64', overrides = {}) {
  const name = 'Companio-Setup-' + version + '-' + arch + '.exe';
  return {
    tag_name: 'v' + version, draft: false, prerelease: version.includes('-rc.'),
    published_at: '2026-12-19T17:04:11Z',
    assets: [{name, state:'uploaded', size:215664421, digest:'sha256:'+digest, browser_download_url:root+'/download/v'+version+'/'+name}],
    ...overrides
  };
}
const response = (data, init = {}) => new Response(JSON.stringify(data), { headers: { 'content-type':'application/json' }, ...init });
const available = [release('1.1.0-rc.40'), release('1.1.0-rc.39')];

test('version comparison is numeric, stable outranks RC of same version, and rejects malformed tags', () => {
  for(const invalid of ['v1.1.0','1.01.0','1.1.0-beta.1','1.1.0-rc.02','1.1.0-rc.9007199254740992','1.1.0/../../../foo','']) assert.equal(parseVersion(invalid), null);
  assert.equal(compareVersions(parseVersion('1.1.0-rc.100'),parseVersion('1.1.0-rc.99')),1);
  assert.equal(compareVersions(parseVersion('1.1.0'),parseVersion('1.1.0-rc.100')),1);
  assert.equal(compareVersions(parseVersion('1.1.1-rc.1'),parseVersion('1.1.0')),1);
});

test('selects latest published compatible channel; treats draft and older versions honestly', () => {
  const found = chooseRelease([release('1.1.0-rc.100','arm64',{draft:true}), release('1.1.0-rc.40'),release('1.1.0-rc.39')],'1.1.0-rc.38','arm64');
  assert.equal(found.status,'available');
  assert.equal(found.latestVersion,'1.1.0-rc.40');
  assert.equal(found.assetName,'Companio-Setup-1.1.0-rc.40-arm64.exe');
  assert.equal(found.sha256,digest);
  assert.equal(found.releaseUrl,root+'/tag/v1.1.0-rc.40');
  assert.equal(chooseRelease(available,'1.1.0-rc.40','arm64').status,'current');
  assert.equal(chooseRelease(available,'1.1.0-rc.41','arm64').status,'current');
  assert.equal(chooseRelease([release('1.2.0-rc.1'),release('1.1.0')],'1.1.0','arm64').status,'current');
  assert.equal(chooseRelease([release('1.1.0')],'1.1.0-rc.40','arm64').status,'available');
  assert.equal(chooseRelease([release('1.1.0-rc.40','x64')],'1.1.0-rc.39','x64').architecture,'x64');
  assert.throws(()=>chooseRelease([], '1.1.0-rc.40','arm64'),/No published release/);
});

test('fails closed for wrong architecture, missing or duplicate assets, non-official URLs, and malformed digests', ()=>{
  const base=release('1.1.0-rc.40');
  const asset=base.assets[0];
  for (const assets of [
    [], [asset,asset], [{...asset, state:'new'}], [{...asset, size:0}],
    [{...asset, digest:null}], [{...asset,digest:'sha256:foo'}],
    [{...asset,browser_download_url:'https://evil.example/installer.exe'}],
    [{...asset,browser_download_url:asset.browser_download_url+'?unexpected=1'}]
  ]) {
    assert.throws(()=>chooseRelease([{...base, assets}], '1.1.0-rc.39','arm64'),/metadata could not be verified/);
  }
  assert.throws(()=>chooseRelease([release('1.1.0-rc.40','x64')],'1.1.0-rc.39','arm64'),/metadata could not be verified/);
  assert.throws(()=>chooseRelease(available,'1.1.0-rc.39','ia32'),/Unsupported/);
  // Do not fall back to an older release when the newest is incomplete.
  assert.throws(()=>chooseRelease([release('1.1.0-rc.41','arm64',{assets:[]}),...available],'1.1.0-rc.39','arm64'),/metadata could not be verified/);
});

test('bounded metadata parser refuses rate limiting, oversized streams, HTML and invalid JSON', async ()=>{
  await assert.rejects(readMetadata(new Response('', {status:429})),/temporarily limited/);
  await assert.rejects(readMetadata(new Response('<html>',{headers:{'content-type':'text/html'}})),/Unexpected release response/);
  await assert.rejects(readMetadata(new Response('x'.repeat(512*1024+1),{headers:{'content-type':'application/json'}})),/too large/);
  await assert.rejects(readMetadata(new Response('invalid',{headers:{'content-type':'application/json'}})),/invalid metadata/);
  assert.deepEqual(await readMetadata(response(available)), available);
});

test('checks are explicit, share concurrent requests, briefly cache results, and open only a confirmed fixed release', async ()=>{
  let calls=0, opened=[], clock=100;
  let complete;
  const checker=new ReleaseUpdateChecker({installedVersion:'1.1.0-rc.39',architecture:'arm64',platform:'win32',now:()=>clock,
    fetchImpl:(url,opts)=>{
      calls++;
      assert.equal(url,RELEASE_API);
      assert.equal(opts.redirect,'error');
      assert.equal(opts.headers.Authorization,undefined);
      return new Promise(resolve=>{complete=resolve});
    },browser:{open:async url=>{opened.push(url);return {success:true}}}});
  assert.equal(calls,0);
  assert.equal((await checker.openRelease()).success,false);
  const a=checker.check(), b=checker.check();
  assert.equal(a,b);
  assert.equal(calls,1);
  assert.equal((await checker.openRelease()).success,false);
  complete(response(available));
  assert.equal((await a).status,'available');
  assert.equal((await checker.check()).status,'available');
  assert.equal(calls,1);
  assert.equal((await checker.openRelease('https://evil.example')).success,true);
  assert.deepEqual(opened,[root+'/tag/v1.1.0-rc.40']);
  clock+=5*60_000+1;
  assert.equal((await checker.openRelease()).success,false);
  const next=checker.check();
  complete(response([], {status:503}));
  assert.equal((await next).status,'error');
  assert.equal((await checker.openRelease()).success,false);
  assert.equal(calls,2);
});

test('network timeout and errors cannot claim an update or leak upstream details', async ()=>{
  const checker=new ReleaseUpdateChecker({installedVersion:'1.1.0-rc.39',architecture:'arm64',platform:'win32',timeoutMs:15,
    fetchImpl:()=>new Promise(()=>{}),browser:{open:async()=>{throw Error('must not open')}}});
  assert.match((await checker.check()).error,/timed out/);
  assert.equal((await checker.openRelease()).success,false);
  checker.fetchImpl=async()=>{throw Error('private details')};
  const failure=await checker.check();
  assert.equal(failure.status,'error');
  assert.doesNotMatch(failure.error,/private details/);
  checker.platform='linux';
  assert.match((await checker.check()).error,/supported Windows/);
});

test('an update installs silently, outlives the app and reopens it', async () => {
  const { EventEmitter } = require('node:events');
  const { runSilentInstaller } = require('../electron/automation/silentInstall.cjs');
  let call, released = false;
  await runSilentInstaller('C:\\temp\\setup.exe', (file, args, options) => {
    const child = Object.assign(new EventEmitter(), { unref: () => { released = true; } });
    call = { file, args, detached: options.detached };
    setImmediate(() => child.emit('spawn'));
    return child;
  });
  assert.deepEqual(call, { file: 'C:\\temp\\setup.exe', args: ['/S', '--updated', '--force-run'], detached: true });
  assert.equal(released, true);
  await assert.rejects(runSilentInstaller('x', () => {
    const child = new EventEmitter();
    setImmediate(() => child.emit('error', Error('missing')));
    return child;
  }), /missing/);
});
