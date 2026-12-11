import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectEmbedStatus,
  detectEmbedStatusForThemes,
  fetchEmbedStatus,
  buildActivationDeepLink,
  parseSettingsData
} from '../src/activation.js';
import { createMockAdmin } from '../src/mock-admin-graphql.js';
import {
  EMBED, APP_HANDLE, EXTENSION_UID, BLOCK_HANDLE, API_KEY, OUR_TYPE, SAME_HANDLE_OTHER_APP_TYPE,
  ACTIVE, DISABLED, NEVER, NO_BLOCKS, settingsData
} from './fixtures.js';

test('detect: enabled block is active; `disabled` absent also counts as active', () => {
  assert.deepEqual(detectEmbedStatus(ACTIVE, EMBED), { status: 'active', blockIds: ['17878678986028907411'] });
  const noFlag = settingsData({ b1: { type: OUR_TYPE, settings: {} } });
  assert.equal(detectEmbedStatus(noFlag, EMBED).status, 'active');
});

test('detect: block kept with disabled: true is "disabled", not "not_enabled"', () => {
  assert.deepEqual(detectEmbedStatus(DISABLED, EMBED), { status: 'disabled', blockIds: ['17878678986028907411'] });
});

test('detect: missing block, missing blocks key, and other apps\' blocks are "not_enabled"', () => {
  assert.equal(detectEmbedStatus(NEVER, EMBED).status, 'not_enabled');
  assert.equal(detectEmbedStatus(NO_BLOCKS, EMBED).status, 'not_enabled');
  assert.equal(detectEmbedStatus(settingsData({}), EMBED).status, 'not_enabled');
  // Same block filename, different app: must not be mistaken for ours.
  const rival = settingsData({ r1: { type: SAME_HANDLE_OTHER_APP_TYPE, disabled: false } });
  assert.equal(detectEmbedStatus(rival, EMBED).status, 'not_enabled');
  assert.equal(detectEmbedStatus(rival, { blockHandle: BLOCK_HANDLE, appHandle: APP_HANDLE }).status, 'not_enabled');
});

test('detect: matching pinned by extensionUid alone or appHandle alone', () => {
  assert.equal(detectEmbedStatus(ACTIVE, { blockHandle: BLOCK_HANDLE, extensionUid: EXTENSION_UID }).status, 'active');
  assert.equal(detectEmbedStatus(ACTIVE, { blockHandle: BLOCK_HANDLE, appHandle: APP_HANDLE }).status, 'active');
  assert.equal(detectEmbedStatus(ACTIVE, { blockHandle: BLOCK_HANDLE, extensionUid: '00000000-0000-0000-0000-000000000000' }).status, 'not_enabled');
  assert.throws(() => detectEmbedStatus(ACTIVE, { blockHandle: BLOCK_HANDLE }), /appHandle or embed.extensionUid/);
  assert.throws(() => detectEmbedStatus(ACTIVE, { appHandle: APP_HANDLE }), /blockHandle/);
});

test('detect: malformed input is "unknown", never "not_enabled" or "active"', () => {
  const cases = [
    ['{ "current": { "blocks": ', 'malformed_settings_data'],
    ['', 'malformed_settings_data'],
    ['[1,2,3]', 'malformed_settings_data'],
    [null, 'malformed_settings_data'],
    [42, 'malformed_settings_data'],
    ['/* never closed', 'malformed_settings_data'],
    ['{"presets":{}}', 'missing_current'],
    ['{"current":"Missing preset","presets":{}}', 'missing_current'],
    [JSON.stringify({ current: { blocks: [] } }), 'malformed_blocks'],
    [JSON.stringify({ current: { blocks: null } }), 'malformed_blocks'],
    [settingsData({ b1: { type: OUR_TYPE, disabled: 'true' } }), 'unexpected_disabled_value']
  ];
  for (const [input, reason] of cases) {
    const r = detectEmbedStatus(input, EMBED);
    assert.equal(r.status, 'unknown', `input ${JSON.stringify(input)}`);
    assert.equal(r.reason, reason, `input ${JSON.stringify(input)}`);
  }
});

test('detect: tolerates BOM, leading comment header, and JSON-escaped slashes in block type', () => {
  const raw = '﻿/*\n * IMPORTANT: The contents of this file are auto-generated.\n */\n' +
    `{"current":{"blocks":{"1":{"type":"shopify:\\/\\/apps\\/${APP_HANDLE}\\/blocks\\/${BLOCK_HANDLE}\\/${EXTENSION_UID}","disabled":false}}}}`;
  assert.equal(detectEmbedStatus(raw, EMBED).status, 'active');
  assert.equal(parseSettingsData(raw).ok, true);
});

test('detect: `current` given as a preset name resolves to that preset', () => {
  const raw = JSON.stringify({ current: 'Dawn', presets: { Dawn: { blocks: { a: { type: OUR_TYPE, disabled: false } } } } });
  assert.equal(detectEmbedStatus(raw, EMBED).status, 'active');
});

test('detect: duplicate blocks, one disabled and one enabled, report active with the enabled id', () => {
  const raw = settingsData({ old: { type: OUR_TYPE, disabled: true }, fresh: { type: OUR_TYPE, disabled: false } });
  assert.deepEqual(detectEmbedStatus(raw, EMBED), { status: 'active', blockIds: ['fresh'] });
});

test('themes: only the published (MAIN) theme counts; draft activations are reported separately', () => {
  const r = detectEmbedStatusForThemes([
    { id: 'gid://shopify/OnlineStoreTheme/1', role: 'MAIN', settingsData: NEVER },
    { id: 'gid://shopify/OnlineStoreTheme/2', role: 'UNPUBLISHED', settingsData: ACTIVE },
    { id: 'gid://shopify/OnlineStoreTheme/3', role: 'DEVELOPMENT', settingsData: '{ broken' }
  ], EMBED);
  assert.equal(r.status, 'not_enabled');
  assert.equal(r.themeId, 'gid://shopify/OnlineStoreTheme/1');
  assert.deepEqual(r.activeOnUnpublished, ['gid://shopify/OnlineStoreTheme/2']);

  assert.equal(detectEmbedStatusForThemes([{ id: 't', role: 'UNPUBLISHED', settingsData: ACTIVE }], EMBED).reason, 'no_main_theme');
  assert.equal(detectEmbedStatusForThemes([
    { id: 'a', role: 'MAIN', settingsData: ACTIVE },
    { id: 'b', role: 'main', settingsData: ACTIVE }
  ], EMBED).reason, 'multiple_main_themes');
});

test('fetchEmbedStatus: reads settings_data.json from text, base64, and URL bodies', async () => {
  for (const bodyKind of ['text', 'base64']) {
    const admin = createMockAdmin({ mainTheme: { id: 'gid://shopify/OnlineStoreTheme/1', settingsData: ACTIVE, bodyKind } });
    const r = await fetchEmbedStatus(admin.graphql, EMBED);
    assert.equal(r.status, 'active', bodyKind);
    assert.equal(r.themeId, 'gid://shopify/OnlineStoreTheme/1');
  }
  const urlAdmin = createMockAdmin({ mainTheme: { id: 't1', settingsData: ACTIVE, bodyKind: 'url' } });
  assert.equal((await fetchEmbedStatus(urlAdmin.graphql, EMBED)).reason, 'body_url_not_fetched');
  const fetched = await fetchEmbedStatus(urlAdmin.graphql, EMBED, { fetchText: async () => ACTIVE });
  assert.equal(fetched.status, 'active');
  const failed = await fetchEmbedStatus(urlAdmin.graphql, EMBED, { fetchText: async () => { throw new Error('expired'); } });
  assert.equal(failed.reason, 'body_url_fetch_failed');
});

test('fetchEmbedStatus: missing read_themes, API failure, and no main theme are "unknown"', async () => {
  const denied = createMockAdmin({ themesErrors: [{ message: 'Access denied for themes field.', extensions: { code: 'ACCESS_DENIED' } }] });
  assert.equal((await fetchEmbedStatus(denied.graphql, EMBED)).reason, 'access_denied_read_themes');
  const throwing = async () => { throw new Error('ECONNRESET'); };
  assert.equal((await fetchEmbedStatus(throwing, EMBED)).reason, 'admin_api_error');
  assert.equal((await fetchEmbedStatus(createMockAdmin().graphql, EMBED)).reason, 'no_main_theme');
});

test('deep link: exact documented format, api_key + handle, "/" not encoded', () => {
  assert.equal(
    buildActivationDeepLink({ shopDomain: 'acme.myshopify.com', apiKey: API_KEY, blockHandle: BLOCK_HANDLE }),
    `https://acme.myshopify.com/admin/themes/current/editor?context=apps&activateAppId=${API_KEY}/promo-bar`
  );
  assert.equal(
    buildActivationDeepLink({ shopDomain: 'acme.myshopify.com', apiKey: API_KEY, blockHandle: BLOCK_HANDLE, template: 'product' }),
    `https://acme.myshopify.com/admin/themes/current/editor?context=apps&template=product&activateAppId=${API_KEY}/promo-bar`
  );
});

test('deep link: rejects custom domains, URLs, bad handles, and undocumented templates', () => {
  const ok = { shopDomain: 'acme.myshopify.com', apiKey: API_KEY, blockHandle: BLOCK_HANDLE };
  for (const shopDomain of ['acme.com', 'https://acme.myshopify.com', 'ACME.myshopify.com', 'acme.myshopify.com/admin', '']) {
    assert.throws(() => buildActivationDeepLink({ ...ok, shopDomain }), /shopDomain/, shopDomain);
  }
  assert.throws(() => buildActivationDeepLink({ ...ok, apiKey: 'a b' }), /apiKey/);
  assert.throws(() => buildActivationDeepLink({ ...ok, blockHandle: 'promo-bar.liquid' }), /blockHandle/);
  assert.throws(() => buildActivationDeepLink({ ...ok, template: 'index' }), /template/);
});
