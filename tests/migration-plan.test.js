import test from 'node:test';
import assert from 'node:assert/strict';
import { planMigration } from '../src/activation.js';
import { matchesLegacySrc } from '../src/legacy-src.js';
import { EMBED, API_KEY, LEGACY_SRC, ACTIVE, DISABLED, NEVER, tag } from './fixtures.js';

const OPTS = { embed: EMBED, apiKey: API_KEY, legacySrcs: [LEGACY_SRC], now: '2026-12-11T00:00:00Z' };
const byShop = (plan) => Object.fromEntries(plan.shops.map((s) => [s.shop, s]));
const types = (s) => s.actions.map((a) => a.type);

test('plan: segments installs and assigns actions', () => {
  const plan = planMigration([
    { shop: 'done.myshopify.com', settingsData: ACTIVE, scriptTags: [] },
    { shop: 'both.myshopify.com', settingsData: ACTIVE, scriptTags: [tag(1), tag(2, 'https://cdn.example-app.com/reviews.js')] },
    { shop: 'off.myshopify.com', settingsData: DISABLED, scriptTags: [tag(3)] },
    { shop: 'never.myshopify.com', settingsData: NEVER, scriptTags: [tag(4)] },
    { shop: 'broken.myshopify.com', settingsData: '{ nope', scriptTags: [tag(5)] },
    { shop: 'other-tag.myshopify.com', settingsData: ACTIVE, scriptTags: [tag(6, 'https://cdn.example-app.com/reviews.js')] }
  ], OPTS);
  const s = byShop(plan);

  assert.equal(s['done.myshopify.com'].segment, 'embed_active');
  assert.deepEqual(s['done.myshopify.com'].actions, []);

  assert.equal(s['both.myshopify.com'].segment, 'scripttag_still_present');
  assert.deepEqual(s['both.myshopify.com'].actions[0].ids, ['gid://shopify/ScriptTag/1'], 'only the matching src is queued');

  assert.equal(s['off.myshopify.com'].segment, 'embed_disabled');
  assert.deepEqual(types(s['off.myshopify.com']), ['banner', 'email', 'deep_link']);
  assert.equal(s['off.myshopify.com'].legacyScriptTags.length, 1, 'tag reported, not queued for deletion');

  assert.equal(s['never.myshopify.com'].segment, 'never_enabled');
  assert.equal(
    s['never.myshopify.com'].actions.find((a) => a.type === 'deep_link').url,
    `https://never.myshopify.com/admin/themes/current/editor?context=apps&activateAppId=${API_KEY}/promo-bar`
  );

  assert.equal(s['broken.myshopify.com'].segment, 'unknown');
  assert.deepEqual(types(s['broken.myshopify.com']), ['recheck']);

  assert.equal(s['other-tag.myshopify.com'].segment, 'embed_active', 'non-matching ScriptTags are not ours to remove');

  // No segment ever schedules a delete unless the embed is active.
  for (const shop of plan.shops) {
    if (shop.embedStatus !== 'active') assert.ok(!types(shop).includes('delete_scripttags'), shop.shop);
  }

  assert.deepEqual(plan.summary.counts, { embed_active: 2, scripttag_still_present: 1, embed_disabled: 1, never_enabled: 1, unknown: 1 });
  assert.equal(plan.summary.activationRate, 3 / 6, 'unknown counts as not active');
  assert.equal(plan.goNoGo.decision, 'no-go');
  assert.equal(plan.goNoGo.daysToCutoff, 80);
  assert.equal(plan.goNoGo.urgency, 'normal');
  assert.equal(plan.goNoGo.blockers.length, 3);
  assert.match(plan.goNoGo.blockers[2], /2 shop\(s\) have not enabled the embed; the widget stops showing for them on 2027-03-01/);
});

test('plan: go only when every shop is active and no ScriptTag is left', () => {
  const plan = planMigration([
    { shop: 'a.myshopify.com', settingsData: ACTIVE, scriptTags: [] },
    { shop: 'b.myshopify.com', settingsData: ACTIVE, scriptTags: [tag(9, 'https://cdn.example-app.com/reviews.js')] }
  ], OPTS);
  assert.equal(plan.goNoGo.decision, 'go');
  assert.deepEqual(plan.goNoGo.blockers, []);
});

test('plan: minActivationRate lets the app owner set the bar explicitly', () => {
  const installs = [
    { shop: 'a.myshopify.com', settingsData: ACTIVE, scriptTags: [] },
    { shop: 'b.myshopify.com', settingsData: NEVER, scriptTags: [tag(1)] }
  ];
  assert.equal(planMigration(installs, OPTS).goNoGo.decision, 'no-go');
  assert.equal(planMigration(installs, { ...OPTS, minActivationRate: 0.5 }).goNoGo.decision, 'go');
  assert.throws(() => planMigration(installs, { ...OPTS, minActivationRate: 2 }), /minActivationRate/);
});

test('plan: urgency rises inside 30 days; after the cutoff leftover tags stop blocking', () => {
  const installs = [
    { shop: 'both.myshopify.com', settingsData: ACTIVE, scriptTags: [tag(1)] },
    { shop: 'never.myshopify.com', settingsData: NEVER, scriptTags: [] }
  ];
  const feb = planMigration(installs, { ...OPTS, now: '2027-02-10T00:00:00Z' });
  assert.equal(feb.goNoGo.urgency, 'high');
  assert.equal(feb.goNoGo.daysToCutoff, 19);
  assert.equal(byShop(feb)['never.myshopify.com'].actions[0].urgency, 'high');

  const after = planMigration(installs, { ...OPTS, now: '2027-03-02T00:00:00Z' });
  assert.equal(after.goNoGo.urgency, 'past_cutoff');
  assert.equal(after.goNoGo.blockers.length, 1, 'double-render blocker dropped: ScriptTags no longer run');
  assert.match(after.goNoGo.blockers[0], /not showing/);
  assert.match(byShop(after)['both.myshopify.com'].actions[0].note, /Housekeeping only/);
});

test('plan: accepts app.extensions()-derived status, multi-theme input, and flags bad input', () => {
  const plan = planMigration([
    { shop: 'bridge.myshopify.com', embedStatus: { status: 'active' }, scriptTags: [] },
    { shop: 'draft.myshopify.com', themes: [
      { id: 'live', role: 'MAIN', settingsData: NEVER },
      { id: 'draft', role: 'UNPUBLISHED', settingsData: ACTIVE }
    ] },
    { shop: 'not-a-shop.com', settingsData: NEVER, scriptTags: [] },
    { shop: 'nodata.myshopify.com' }
  ], OPTS);
  const s = byShop(plan);
  assert.equal(s['bridge.myshopify.com'].segment, 'embed_active');
  assert.equal(s['draft.myshopify.com'].segment, 'never_enabled');
  assert.equal(s['draft.myshopify.com'].scriptTagsKnown, false);
  assert.ok(types(s['draft.myshopify.com']).includes('note'), 'tells the merchant it is on in a theme that is not live');
  assert.equal(s['not-a-shop.com'].segment, 'unknown');
  assert.equal(s['not-a-shop.com'].reason, 'invalid_install');
  assert.equal(s['nodata.myshopify.com'].reason, 'no_theme_data');
  assert.throws(() => planMigration([], { ...OPTS, legacySrcs: [] }), /legacySrcs/);
});

test('src matching: host + path, ignores query strings, rejects other hosts and non-URLs', () => {
  const legacy = [LEGACY_SRC];
  assert.ok(matchesLegacySrc('https://cdn.example-app.com/promo-bar.js?shop=a.myshopify.com&v=3', legacy));
  assert.ok(matchesLegacySrc('//CDN.example-app.com/promo-bar.js', legacy));
  assert.ok(!matchesLegacySrc('https://cdn.example-app.com/promo-bar.js.map', legacy));
  assert.ok(!matchesLegacySrc('https://evil.example.net/promo-bar.js', legacy));
  assert.ok(!matchesLegacySrc('javascript:alert(1)', legacy));
  assert.ok(!matchesLegacySrc(undefined, legacy));
});
