'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');

test('Control Center keeps visited tabs alive inside a persistent shell without entrance reload animations', () => {
  const appSrc = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
  // DashboardLayout must be imported statically outside <Suspense> so sidebar/header never unmount
  assert.match(appSrc, /import\s+\{\s*DashboardLayout/);
  assert.doesNotMatch(appSrc, /lazy\(\(\)\s*=>\s*import\(['"]\.\/components\/dashboard\/DashboardLayout['"]\)/);

  // Keep-alive panes preserve visited tabs and suspend inactive tab work
  assert.match(appSrc, /visitedTabs/);
  assert.match(appSrc, /KeepAliveTabPane/);
  assert.match(appSrc, /data-tab-pane/);
  assert.match(appSrc, /isActive=\{currentTab ===/);

  // Re-clicking active tab is an intentional no-op
  assert.match(appSrc, /if\s*\(nextTab === currentTab\)/);
  assert.match(appSrc, /duplicateClickNoOps/);

  // Scroll positions are persisted per tab and secondary chunks preloaded on idle
  assert.match(appSrc, /tabScrollPositionsRef/);
  assert.match(appSrc, /PRELOADABLE_TABS/);

  const css = fs.readFileSync(path.join(root, 'src/index.css'), 'utf8');
  assert.doesNotMatch(css, /@keyframes\s+studioPageIn/);
  assert.match(css, /\.control-tab-pane\[hidden\]/);
});

test('None of the Control Center pages replay page-level animate-in entrance transitions on mount', () => {
  const dashboardDir = path.join(root, 'src/components/dashboard');
  const files = fs.readdirSync(dashboardDir).filter((f) => f.endsWith('.tsx'));
  for (const file of files) {
    const src = fs.readFileSync(path.join(dashboardDir, file), 'utf8');
    assert.doesNotMatch(src, /animate-in\s+fade-in/, `${file} must not replay fade-in page entrance transitions`);
  }
});

test('dashboardRuntimeCache uses TTL deduplication and multiplexed IPC progress subscriptions', () => {
  const cacheSrc = fs.readFileSync(path.join(root, 'src/services/dashboardRuntimeCache.ts'), 'utf8');
  assert.match(cacheSrc, /fetchWithTtl/);
  assert.match(cacheSrc, /subscribeManagedAiProgress/);
  assert.match(cacheSrc, /managedProgressListeners/);
  assert.match(cacheSrc, /invalidate/);
});
