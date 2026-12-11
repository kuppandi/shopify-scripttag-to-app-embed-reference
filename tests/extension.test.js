import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';
import { BLOCK_HANDLE } from './fixtures.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ext = join(root, 'extensions', 'promo-bar-embed');
const liquidPath = join(ext, 'blocks', `${BLOCK_HANDLE}.liquid`);
const liquid = readFileSync(liquidPath, 'utf8');
const schemaMatch = /\{%\s*schema\s*%\}([\s\S]*?)\{%\s*endschema\s*%\}/.exec(liquid);
const schema = JSON.parse(schemaMatch[1]);
const markup = liquid.slice(0, schemaMatch.index);
const js = readFileSync(join(ext, 'assets', 'promo-bar.js'), 'utf8');
const css = readFileSync(join(ext, 'assets', 'promo-bar.css'), 'utf8');

test('extension: toml declares a theme extension; block file name is the deep-link handle', () => {
  const toml = readFileSync(join(ext, 'shopify.extension.toml'), 'utf8');
  assert.match(toml, /^type\s*=\s*"theme"\s*$/m);
  assert.match(toml, /^name\s*=\s*"[^"]+"\s*$/m);
  assert.ok(existsSync(liquidPath), 'blocks/promo-bar.liquid backs activateAppId=<api_key>/promo-bar');
});

test('extension: schema is a valid app embed (target head|compliance_head|body) with existing assets', () => {
  assert.equal(typeof schema.name, 'string');
  assert.ok(['head', 'compliance_head', 'body'].includes(schema.target));
  assert.ok(existsSync(join(ext, 'assets', schema.javascript)));
  assert.ok(existsSync(join(ext, 'assets', schema.stylesheet)));
});

test('extension: settings are well-formed and every one is used by the markup (and vice versa)', () => {
  const allowed = new Set(['text', 'url', 'color', 'select', 'checkbox', 'range']);
  const ids = schema.settings.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length, 'unique ids');
  for (const s of schema.settings) {
    assert.ok(allowed.has(s.type), `${s.id}: ${s.type}`);
    assert.equal(typeof s.label, 'string');
    if (s.type === 'select') assert.ok(s.options.some((o) => o.value === s.default), `${s.id} default in options`);
    if (s.type === 'range') {
      assert.ok(s.default >= s.min && s.default <= s.max, `${s.id} default in range`);
      assert.ok((s.max - s.min) / s.step <= 101, `${s.id} has at most 101 steps`);
    }
  }
  const used = new Set([...markup.matchAll(/block\.settings\.([a-z_]+)/g)].map((m) => m[1]));
  assert.deepEqual([...used].sort(), [...ids].sort());
});

test('extension: every key the old ScriptTag config had maps to a block setting', () => {
  const legacy = readFileSync(join(root, 'legacy', 'promo-bar-scripttag.js'), 'utf8');
  const mapped = [...legacy.matchAll(/->\s+block\.settings\.([a-z_]+)/g)].map((m) => m[1]);
  assert.equal(mapped.length, 8);
  for (const id of mapped) assert.ok(schema.settings.some((s) => s.id === id), id);
});

test('extension: no network calls in the embed; assets within documented size guidance', () => {
  const network = /\bfetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource|import\s*\(|https?:\/\//;
  assert.doesNotMatch(js, network);
  assert.doesNotMatch(css, /url\(|@import|https?:\/\//);
  assert.doesNotMatch(markup, /https?:\/\/|<script[^>]+src=/);
  assert.ok(statSync(join(ext, 'assets', 'promo-bar.js')).size < 10 * 1024, 'JS < 10 KB');
  assert.ok(statSync(join(ext, 'assets', 'promo-bar.css')).size < 100 * 1024, 'CSS < 100 KB');
  // User text is escaped before output.
  assert.match(markup, /block\.settings\.message \| escape/);
});

function loadAsset({ stored = null, readyState = 'complete', storageThrows = false } = {}) {
  const store = new Map(stored === null ? [] : [['sp-promo-bar:k', String(stored)]]);
  const listeners = {};
  const attrs = { 'data-dismiss-key': 'sp-promo-bar:k', 'data-dismiss-days': '7' };
  const close = { addEventListener: (ev, fn) => { listeners[`close:${ev}`] = fn; } };
  const bar = {
    hidden: false,
    getAttribute: (k) => attrs[k] ?? null,
    setAttribute: (k, v) => { attrs[k] = v; },
    querySelector: (sel) => (sel === '.sp-promo-bar__close' ? close : null)
  };
  const localStorage = {
    getItem: (k) => { if (storageThrows) throw new Error('blocked'); return store.get(k) ?? null; },
    setItem: (k, v) => { if (storageThrows) throw new Error('blocked'); store.set(k, v); }
  };
  const document = {
    readyState,
    getElementById: (id) => (id === 'sp-promo-bar' ? bar : null),
    addEventListener: (ev, fn) => { listeners[`doc:${ev}`] = fn; }
  };
  const now = Date.UTC(2026, 11, 11);
  const FakeDate = { now: () => now };
  vm.runInNewContext(js, { window: { localStorage }, document, Date: FakeDate, Number, String });
  return { bar, store, listeners, now };
}

test('asset: dismiss hides the bar and remembers it for dismiss_days; storage errors are safe', () => {
  const a = loadAsset();
  assert.equal(a.bar.hidden, false);
  a.listeners['close:click']();
  assert.equal(a.bar.hidden, true);
  assert.equal(Number(a.store.get('sp-promo-bar:k')), a.now + 7 * 24 * 60 * 60 * 1000);

  assert.equal(loadAsset({ stored: Date.UTC(2026, 11, 12) }).bar.hidden, true, 'still inside the dismiss window');
  assert.equal(loadAsset({ stored: Date.UTC(2026, 11, 10) }).bar.hidden, false, 'window expired');

  const blocked = loadAsset({ storageThrows: true });
  assert.equal(blocked.bar.hidden, false);
  blocked.listeners['close:click']();
  assert.equal(blocked.bar.hidden, true);
});

test('asset: waits for DOMContentLoaded when loaded before the body block is parsed', () => {
  const a = loadAsset({ readyState: 'loading' });
  assert.equal(typeof a.listeners['doc:DOMContentLoaded'], 'function');
  assert.equal(a.listeners['close:click'], undefined, 'not wired until the DOM is ready');
  a.listeners['doc:DOMContentLoaded']();
  assert.equal(typeof a.listeners['close:click'], 'function');
});
