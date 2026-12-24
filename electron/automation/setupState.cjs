'use strict';
const fs = require('node:fs');
const path = require('node:path');
const COMPLETE = 'setup-complete.json';

function hasCompletedSetup(userData, manifest) {
  try {
    const completion = JSON.parse(fs.readFileSync(path.join(userData, COMPLETE), 'utf8'));
    if (completion?.completed === true) return true;
  } catch {}
  // A first-install manifest is a durable pending transaction. Downloading
  // a model or writing history during setup must not turn it into an upgrade.
  if (manifest?.isUpgrade === false) return false;
  if (manifest?.isUpgrade === true) return true;
  return ['managed-ai/config.json', 'companio_history_v1.json', 'companio_memory_v1.json', 'companio_secrets_v1.json']
    .some(file => fs.existsSync(path.join(userData, file)));
}

function shouldOpenSetup({ userData, manifest, installer, force, smoke }) {
  if (smoke) return false;
  if (force) return true;
  return (installer || manifest?.isUpgrade === false) && !hasCompletedSetup(userData, manifest);
}

function markSetupComplete(userData) {
  fs.mkdirSync(userData, { recursive: true });
  const target = path.join(userData, COMPLETE);
  const tmp = target + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ completed: true, completedAt: new Date().toISOString() }), 'utf8');
  fs.renameSync(tmp, target);
}

module.exports = { hasCompletedSetup, shouldOpenSetup, markSetupComplete };
