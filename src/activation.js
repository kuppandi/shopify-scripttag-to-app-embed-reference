import { matchesLegacySrc } from './legacy-src.js';

/** Shopify stops running ScriptTags on storefronts on this date (script-tag-deprecation docs). */
export const SCRIPTTAG_STOREFRONT_CUTOFF = '2027-03-01T00:00:00Z';

export const EMBED_STATUS = Object.freeze({
  ACTIVE: 'active', // block present in the published theme and not disabled
  DISABLED: 'disabled', // merchant enabled it once, then turned it off (block kept, disabled: true)
  NOT_ENABLED: 'not_enabled', // never enabled on this theme (block absent from settings_data.json)
  UNKNOWN: 'unknown' // could not tell: malformed file, no access, no main theme, ...
});

export const SEGMENTS = Object.freeze({
  EMBED_ACTIVE: 'embed_active',
  SCRIPTTAG_STILL_PRESENT: 'scripttag_still_present', // embed active AND old ScriptTag still registered
  EMBED_DISABLED: 'embed_disabled',
  NEVER_ENABLED: 'never_enabled',
  UNKNOWN: 'unknown'
});

const DAY_MS = 24 * 60 * 60 * 1000;
const BLOCK_TYPE_RE = /^shopify:\/\/apps\/([^/]+)\/blocks\/([^/]+)\/([^/]+)$/;
const SHOP_DOMAIN_RE = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/;
const API_KEY_RE = /^[A-Za-z0-9_-]+$/;
const HANDLE_RE = /^[a-z0-9_-]+$/;
const DEEP_LINK_TEMPLATES = new Set(['product', 'collection', 'article', 'blog']);

/**
 * Published-theme settings_data.json via the GraphQL Admin API (needs read_themes).
 * `themes(roles: [MAIN])` returns the one published theme; `files(filenames:)` reads the file.
 */
export const MAIN_THEME_SETTINGS_QUERY = `#graphql
query MainThemeSettingsData {
  themes(first: 1, roles: [MAIN]) {
    nodes {
      id
      name
      role
      files(filenames: ["config/settings_data.json"], first: 1) {
        nodes {
          filename
          body {
            ... on OnlineStoreThemeFileBodyText { content }
            ... on OnlineStoreThemeFileBodyBase64 { contentBase64 }
            ... on OnlineStoreThemeFileBodyUrl { url }
          }
        }
      }
    }
  }
}`;

function unknown(reason, detail) {
  return detail === undefined
    ? { status: EMBED_STATUS.UNKNOWN, reason, blockIds: [] }
    : { status: EMBED_STATUS.UNKNOWN, reason, detail, blockIds: [] };
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function assertEmbedConfig(embed) {
  if (!isPlainObject(embed) || typeof embed.blockHandle !== 'string' || !HANDLE_RE.test(embed.blockHandle)) {
    throw new TypeError('embed.blockHandle is required (the block filename without .liquid)');
  }
  // A bare handle like "promo-bar" could belong to another app's embed. Pin it to this app.
  if (!embed.appHandle && !embed.extensionUid) {
    throw new TypeError('embed.appHandle or embed.extensionUid is required so other apps\' blocks never match');
  }
}

/**
 * Parses settings_data.json text. Tolerates a UTF-8 BOM and leading block
 * comments (theme JSON files saved by Shopify can start with an auto-generated
 * comment header). Never throws.
 */
export function parseSettingsData(content) {
  if (isPlainObject(content)) return { ok: true, data: content };
  if (typeof content !== 'string') return { ok: false, error: 'settings_data is not a string' };
  let text = content.replace(/^﻿/, '').trimStart();
  while (text.startsWith('/*')) {
    const end = text.indexOf('*/');
    if (end === -1) return { ok: false, error: 'unterminated comment' };
    text = text.slice(end + 2).trimStart();
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch (err) {
    return { ok: false, error: err.message };
  }
  if (!isPlainObject(data)) return { ok: false, error: 'settings_data root is not an object' };
  return { ok: true, data };
}

/** `current` is an object once the theme editor has saved; a fresh theme may hold a preset name instead. */
function resolveCurrent(data) {
  if (isPlainObject(data.current)) return data.current;
  if (typeof data.current === 'string' && isPlainObject(data.presets) && isPlainObject(data.presets[data.current])) {
    return data.presets[data.current];
  }
  return null;
}

export function parseBlockType(type) {
  if (typeof type !== 'string') return null;
  const m = BLOCK_TYPE_RE.exec(type);
  return m ? { appHandle: m[1], blockHandle: m[2], extensionUid: m[3] } : null;
}

function blockMatches(type, embed) {
  const parsed = parseBlockType(type);
  if (!parsed || parsed.blockHandle !== embed.blockHandle) return false;
  if (embed.extensionUid && parsed.extensionUid !== embed.extensionUid) return false;
  if (embed.appHandle && parsed.appHandle !== embed.appHandle) return false;
  return true;
}

/**
 * Reports whether this app's embed is on, given ONE theme's settings_data.json.
 * Docs: the block is written to settings_data.json only after the first enable;
 * turning it off later keeps the block and sets `disabled: true`.
 *
 * @param {string|object} content settings_data.json text (or parsed object)
 * @param {{ blockHandle: string, appHandle?: string, extensionUid?: string }} embed
 * @returns {{ status: string, reason?: string, detail?: string, blockIds: string[] }}
 */
export function detectEmbedStatus(content, embed) {
  assertEmbedConfig(embed);
  const parsed = parseSettingsData(content);
  if (!parsed.ok) return unknown('malformed_settings_data', parsed.error);

  const current = resolveCurrent(parsed.data);
  if (!current) return unknown('missing_current');
  if (current.blocks === undefined) return { status: EMBED_STATUS.NOT_ENABLED, blockIds: [] };
  if (!isPlainObject(current.blocks)) return unknown('malformed_blocks');

  const matches = Object.entries(current.blocks).filter(([, block]) => isPlainObject(block) && blockMatches(block.type, embed));
  if (matches.length === 0) return { status: EMBED_STATUS.NOT_ENABLED, blockIds: [] };

  const enabled = [];
  const disabled = [];
  for (const [id, block] of matches) {
    if (block.disabled === undefined || block.disabled === false) enabled.push(id);
    else if (block.disabled === true) disabled.push(id);
    // Any other value is unexpected; refuse to guess (cleanup must never act on a guess).
    else return unknown('unexpected_disabled_value', `${id}: ${JSON.stringify(block.disabled)}`);
  }
  if (enabled.length > 0) return { status: EMBED_STATUS.ACTIVE, blockIds: enabled };
  return { status: EMBED_STATUS.DISABLED, blockIds: disabled };
}

/**
 * Multi-theme view. Only the published (MAIN) theme counts: an embed enabled on a
 * draft theme does not run on the storefront. Draft-theme activations are reported
 * so the merchant email can say "you turned it on in a theme that isn't live".
 *
 * @param {{ id: string, name?: string, role: string, settingsData: string|object }[]} themes
 */
export function detectEmbedStatusForThemes(themes, embed) {
  assertEmbedConfig(embed);
  if (!Array.isArray(themes)) return unknown('no_theme_data');
  const isMain = (t) => isPlainObject(t) && typeof t.role === 'string' && t.role.toUpperCase() === 'MAIN';
  const mains = themes.filter(isMain);
  if (mains.length === 0) return { ...unknown('no_main_theme'), activeOnUnpublished: [] };
  if (mains.length > 1) return { ...unknown('multiple_main_themes'), activeOnUnpublished: [] };

  const result = detectEmbedStatus(mains[0].settingsData, embed);
  const activeOnUnpublished = themes
    .filter((t) => isPlainObject(t) && !isMain(t))
    .filter((t) => detectEmbedStatus(t.settingsData, embed).status === EMBED_STATUS.ACTIVE)
    .map((t) => t.id);
  return { ...result, themeId: mains[0].id, activeOnUnpublished };
}

/**
 * Reads the published theme's settings_data.json through the GraphQL Admin API and
 * returns its embed status. Never throws for API problems; returns status "unknown".
 *
 * @param {(query: string, variables?: object) => Promise<{ data?: any, errors?: any[] }>} graphql
 * @param {object} embed
 * @param {{ fetchText?: (url: string) => Promise<string> }} [options] needed only if Shopify
 *   returns the body as a short-lived URL; without it that case is "unknown".
 */
export async function fetchEmbedStatus(graphql, embed, { fetchText } = {}) {
  assertEmbedConfig(embed);
  let res;
  try {
    res = await graphql(MAIN_THEME_SETTINGS_QUERY);
  } catch (err) {
    return unknown('admin_api_error', err?.message ?? String(err));
  }
  if (Array.isArray(res?.errors) && res.errors.length > 0) {
    const denied = res.errors.some((e) => e?.extensions?.code === 'ACCESS_DENIED');
    return unknown(denied ? 'access_denied_read_themes' : 'graphql_errors', res.errors.map((e) => e?.message).join('; '));
  }
  const themes = res?.data?.themes?.nodes;
  if (!Array.isArray(themes) || themes.length === 0) return unknown('no_main_theme');
  const theme = themes[0];
  const body = theme?.files?.nodes?.[0]?.body;
  if (!body) return unknown('settings_data_missing');

  let content;
  if (typeof body.content === 'string') content = body.content;
  else if (typeof body.contentBase64 === 'string') content = Buffer.from(body.contentBase64, 'base64').toString('utf8');
  else if (typeof body.url === 'string') {
    if (!fetchText) return unknown('body_url_not_fetched');
    try {
      content = await fetchText(body.url);
    } catch (err) {
      return unknown('body_url_fetch_failed', err?.message ?? String(err));
    }
  } else return unknown('settings_data_missing');

  return detectEmbedStatusForThemes([{ id: theme.id, name: theme.name, role: theme.role ?? 'MAIN', settingsData: content }], embed);
}

/**
 * Theme editor deep link that opens the App embeds panel with this embed switched on.
 * The merchant still has to click Save; no API activates an embed for them.
 * Format: https://<shop>/admin/themes/current/editor?context=apps&template={template}&activateAppId={api_key}/{handle}
 */
export function buildActivationDeepLink({ shopDomain, apiKey, blockHandle, template } = {}) {
  if (typeof shopDomain !== 'string' || !SHOP_DOMAIN_RE.test(shopDomain)) {
    throw new TypeError(`shopDomain must be a <shop>.myshopify.com domain, got ${JSON.stringify(shopDomain)}`);
  }
  if (typeof apiKey !== 'string' || !API_KEY_RE.test(apiKey)) {
    throw new TypeError('apiKey must be the app client_id (api_key), not the deprecated extension uuid');
  }
  if (typeof blockHandle !== 'string' || !HANDLE_RE.test(blockHandle)) {
    throw new TypeError('blockHandle must be the block filename without .liquid');
  }
  if (template !== undefined && !DEEP_LINK_TEMPLATES.has(template)) {
    throw new TypeError(`template must be one of ${[...DEEP_LINK_TEMPLATES].join(', ')} or omitted (index)`);
  }
  // Built by hand: URLSearchParams would encode the "/" in activateAppId.
  const templatePart = template ? `&template=${template}` : '';
  return `https://${shopDomain}/admin/themes/current/editor?context=apps${templatePart}&activateAppId=${apiKey}/${blockHandle}`;
}

function resolveInstallStatus(install, embed) {
  if (isPlainObject(install.embedStatus) && typeof install.embedStatus.status === 'string') return install.embedStatus;
  if (Array.isArray(install.themes)) return detectEmbedStatusForThemes(install.themes, embed);
  if (install.settingsData !== undefined) return detectEmbedStatus(install.settingsData, embed);
  return unknown('no_theme_data');
}

/**
 * Segments installs and lists the next action for each, with a go/no-go for the cutoff.
 *
 * @param {Array<{ shop: string, themes?: object[], settingsData?: string, embedStatus?: object,
 *                 scriptTags?: { id: string, src: string }[] }>} installs
 * @param {{ embed: object, apiKey: string, legacySrcs: string[], now?: Date|number|string,
 *           cutoff?: Date|number|string, minActivationRate?: number, template?: string }} options
 */
export function planMigration(installs, options = {}) {
  const { embed, apiKey, legacySrcs, template, minActivationRate = 1 } = options;
  assertEmbedConfig(embed);
  if (!Array.isArray(installs)) throw new TypeError('installs must be an array');
  if (!Array.isArray(legacySrcs) || legacySrcs.length === 0) throw new TypeError('legacySrcs must list the old ScriptTag src URL(s)');
  if (!(minActivationRate >= 0 && minActivationRate <= 1)) throw new TypeError('minActivationRate must be between 0 and 1');

  const now = new Date(options.now ?? Date.now()).getTime();
  const cutoff = new Date(options.cutoff ?? SCRIPTTAG_STOREFRONT_CUTOFF).getTime();
  if (Number.isNaN(now) || Number.isNaN(cutoff)) throw new TypeError('now and cutoff must be valid dates');
  const daysToCutoff = Math.ceil((cutoff - now) / DAY_MS);
  const pastCutoff = daysToCutoff <= 0;
  const urgency = pastCutoff ? 'past_cutoff' : daysToCutoff <= 30 ? 'high' : 'normal';

  const shops = installs.map((install) => {
    const shop = install?.shop;
    const status = resolveInstallStatus(install ?? {}, embed);
    const scriptTagsKnown = Array.isArray(install?.scriptTags);
    const legacyScriptTags = scriptTagsKnown
      ? install.scriptTags.filter((t) => isPlainObject(t) && matchesLegacySrc(t.src, legacySrcs)).map(({ id, src }) => ({ id, src }))
      : [];
    const base = { shop, embedStatus: status.status, reason: status.reason, scriptTagsKnown, legacyScriptTags, activeOnUnpublished: status.activeOnUnpublished ?? [] };

    if (status.status === EMBED_STATUS.ACTIVE) {
      if (legacyScriptTags.length > 0) {
        return {
          ...base,
          segment: SEGMENTS.SCRIPTTAG_STILL_PRESENT,
          actions: [{
            type: 'delete_scripttags',
            ids: legacyScriptTags.map((t) => t.id),
            note: pastCutoff
              ? 'Housekeeping only: ScriptTags no longer run after the cutoff.'
              : 'Embed and ScriptTag both run: the bar renders twice. Run scripttag-cleanup (dry run first).'
          }]
        };
      }
      return { ...base, segment: SEGMENTS.EMBED_ACTIVE, actions: [] };
    }

    if (status.status === EMBED_STATUS.UNKNOWN) {
      return { ...base, segment: SEGMENTS.UNKNOWN, actions: [{ type: 'recheck', reason: status.reason, note: 'Never delete ScriptTags for this shop until the status is known.' }] };
    }

    let deepLink;
    try {
      deepLink = buildActivationDeepLink({ shopDomain: shop, apiKey, blockHandle: embed.blockHandle, template });
    } catch (err) {
      return { ...base, embedStatus: EMBED_STATUS.UNKNOWN, reason: 'invalid_install', segment: SEGMENTS.UNKNOWN, actions: [{ type: 'recheck', reason: err.message }] };
    }

    const disabled = status.status === EMBED_STATUS.DISABLED;
    const actions = [
      { type: 'banner', urgency, deepLink, note: disabled ? 'Show once: the merchant may have turned it off on purpose.' : 'Show until the embed is active.' },
      { type: 'email', urgency, deepLink, note: disabled ? 'One email; respect an intentional opt-out.' : 'Explain the cutoff date and the one-click step.' },
      { type: 'deep_link', url: deepLink }
    ];
    if (base.activeOnUnpublished.length > 0) {
      actions.push({ type: 'note', note: 'Embed is on in an unpublished theme only; it must be on in the published theme.' });
    }
    return { ...base, segment: disabled ? SEGMENTS.EMBED_DISABLED : SEGMENTS.NEVER_ENABLED, actions };
  });

  const counts = Object.fromEntries(Object.values(SEGMENTS).map((s) => [s, 0]));
  for (const s of shops) counts[s.segment] += 1;
  const total = shops.length;
  const active = counts[SEGMENTS.EMBED_ACTIVE] + counts[SEGMENTS.SCRIPTTAG_STILL_PRESENT];
  const notActive = counts[SEGMENTS.EMBED_DISABLED] + counts[SEGMENTS.NEVER_ENABLED];
  // Unknown counts as not active: the rate is a floor, never an overstatement.
  const activationRate = total === 0 ? 1 : active / total;

  const blockers = [];
  if (counts[SEGMENTS.UNKNOWN] > 0) blockers.push(`${counts[SEGMENTS.UNKNOWN]} shop(s) have an unknown embed status; re-check them.`);
  if (!pastCutoff && counts[SEGMENTS.SCRIPTTAG_STILL_PRESENT] > 0) {
    blockers.push(`${counts[SEGMENTS.SCRIPTTAG_STILL_PRESENT]} shop(s) run both the embed and the ScriptTag; run the cleanup.`);
  }
  if (activationRate < minActivationRate && notActive > 0) {
    blockers.push(pastCutoff
      ? `${notActive} shop(s) have not enabled the embed; the widget is not showing on their storefront.`
      : `${notActive} shop(s) have not enabled the embed; the widget stops showing for them on ${new Date(cutoff).toISOString().slice(0, 10)}.`);
  }

  return {
    shops,
    summary: { total, counts, active, activationRate, minActivationRate },
    goNoGo: {
      decision: blockers.length === 0 ? 'go' : 'no-go',
      cutoff: new Date(cutoff).toISOString(),
      daysToCutoff,
      urgency,
      blockers
    }
  };
}
