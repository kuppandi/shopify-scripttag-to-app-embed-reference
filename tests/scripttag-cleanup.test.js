import test from 'node:test';
import assert from 'node:assert/strict';
import { runScriptTagCleanup, planScriptTagCleanup, listScriptTags } from '../src/scripttag-cleanup.js';
import { createMockAdmin } from '../src/mock-admin-graphql.js';
import { EMBED, LEGACY_SRC, ACTIVE, DISABLED, NEVER, tag } from './fixtures.js';

const SHOP = 'acme.myshopify.com';
const OTHER = 'https://cdn.example-app.com/reviews.js';
const theme = (settingsData) => ({ id: 'gid://shopify/OnlineStoreTheme/1', settingsData });
const run = (admin, extra = {}) =>
  runScriptTagCleanup({ shop: SHOP, graphql: admin.graphql, embed: EMBED, legacySrcs: [LEGACY_SRC], ...extra });

test('cleanup: never deletes while the embed is not active (never enabled, disabled, malformed, no access, no theme)', async () => {
  const setups = [
    { mainTheme: theme(NEVER) },
    { mainTheme: theme(DISABLED) },
    { mainTheme: theme('{ "current": ') },
    { themesErrors: [{ message: 'Access denied', extensions: { code: 'ACCESS_DENIED' } }] },
    { mainTheme: null }
  ];
  for (const setup of setups) {
    const admin = createMockAdmin({ ...setup, scriptTags: [tag(1), tag(2)] });
    const report = await run(admin, { dryRun: false });
    assert.equal(admin.deleteCalls().length, 0, JSON.stringify(setup).slice(0, 60));
    assert.equal(report.deleted.length, 0);
    assert.equal(report.planned.length, 0);
    assert.equal(report.waiting.length, 2, 'matched tags are reported as waiting on activation');
    assert.match(report.blockedReason, /^embed_not_active/);
    assert.equal(admin.remainingScriptTags().length, 2);
  }
});

test('cleanup: embed enabled only on an unpublished theme does not unlock deletion', async () => {
  // fetchEmbedStatus reads the MAIN theme only; the mock's main theme is not enabled.
  const admin = createMockAdmin({ mainTheme: theme(NEVER), scriptTags: [tag(1)] });
  await run(admin, { dryRun: false });
  assert.equal(admin.deleteCalls().length, 0);
});

test('cleanup: dry run is the default and anything but literal false stays a dry run', async () => {
  for (const extra of [{}, { dryRun: undefined }, { dryRun: true }, { dryRun: 0 }, { dryRun: 'false' }, { dryRun: null }]) {
    const admin = createMockAdmin({ mainTheme: theme(ACTIVE), scriptTags: [tag(1), tag(2, OTHER)] });
    const report = await run(admin, extra);
    assert.equal(report.mode, 'dry-run', JSON.stringify(extra));
    assert.deepEqual(report.planned.map((t) => t.id), ['gid://shopify/ScriptTag/1']);
    assert.equal(admin.deleteCalls().length, 0);
    assert.equal(admin.remainingScriptTags().length, 2);
  }
});

test('cleanup: live run deletes only matching tags, and a second run is a no-op', async () => {
  const admin = createMockAdmin({ mainTheme: theme(ACTIVE), scriptTags: [tag(1), tag(2, OTHER), tag(3, `${LEGACY_SRC}?v=2`)] });
  const first = await run(admin, { dryRun: false });
  assert.deepEqual(first.deleted.map((t) => t.id), ['gid://shopify/ScriptTag/1', 'gid://shopify/ScriptTag/3']);
  assert.deepEqual(first.kept.map((t) => t.id), ['gid://shopify/ScriptTag/2']);
  assert.deepEqual(first.failed, []);
  assert.deepEqual(admin.remainingScriptTags().map((t) => t.src), [OTHER]);

  const second = await run(admin, { dryRun: false });
  assert.deepEqual(second.planned, []);
  assert.deepEqual(second.deleted, []);
  assert.deepEqual(second.failed, []);
  assert.equal(admin.deleteCalls().length, 2, 'no extra delete calls on re-run');
});

test('cleanup: a failed delete is reported and does not stop the others', async () => {
  const admin = createMockAdmin({
    mainTheme: theme(ACTIVE),
    scriptTags: [tag(1), tag(2), tag(3)],
    failDeleteFor: new Set(['gid://shopify/ScriptTag/2'])
  });
  const report = await run(admin, { dryRun: false });
  assert.deepEqual(report.deleted.map((t) => t.id), ['gid://shopify/ScriptTag/1', 'gid://shopify/ScriptTag/3']);
  assert.deepEqual(report.failed.map((t) => [t.id, t.error]), [['gid://shopify/ScriptTag/2', 'Simulated failure']]);
});

test('cleanup: refuses to run without an explicit src list (no match-all)', async () => {
  const admin = createMockAdmin({ mainTheme: theme(ACTIVE), scriptTags: [tag(1)] });
  await assert.rejects(() => run(admin, { legacySrcs: [], dryRun: false }), /legacySrcs/);
  await assert.rejects(() => run(admin, { legacySrcs: undefined, dryRun: false }), /legacySrcs/);
  assert.equal(admin.calls.length, 0, 'fails before touching the API');
  assert.throws(() => planScriptTagCleanup({ scriptTags: [tag(1)], legacySrcs: [], embedStatus: { status: 'active' } }), /legacySrcs/);
});

test('listScriptTags: follows pagination and stops on a stuck cursor', async () => {
  const admin = createMockAdmin({ scriptTags: [1, 2, 3, 4, 5].map((n) => tag(n)), pageSize: 2 });
  const tags = await listScriptTags(admin.graphql);
  assert.equal(tags.length, 5);
  assert.equal(admin.calls.filter((c) => c.op === 'scriptTags').length, 3);

  const stuck = async () => ({ data: { scriptTags: { edges: [], pageInfo: { hasNextPage: true, endCursor: null } } } });
  await assert.rejects(() => listScriptTags(stuck), /cursor did not advance/);
});
