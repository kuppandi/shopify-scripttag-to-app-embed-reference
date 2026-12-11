// Shared test data. Block `type` strings follow the documented format
// shopify://apps/<app_name>/blocks/<block_name>/<unique_ID>.
export const APP_HANDLE = 'promo-bar-app';
export const EXTENSION_UID = '5c2f4c1e-8b7a-4b8e-9f0e-2d1a3b4c5d6e';
export const BLOCK_HANDLE = 'promo-bar';
export const API_KEY = '0123456789abcdef0123456789abcdef';
export const LEGACY_SRC = 'https://cdn.example-app.com/promo-bar.js';
export const EMBED = { appHandle: APP_HANDLE, extensionUid: EXTENSION_UID, blockHandle: BLOCK_HANDLE };

export const OUR_TYPE = `shopify://apps/${APP_HANDLE}/blocks/${BLOCK_HANDLE}/${EXTENSION_UID}`;
export const OTHER_APP_TYPE = 'shopify://apps/faceforms-better-pop-ups/blocks/app-embed/f2173231-e611-461d-884b-bd8e6cc2ded4';
// Another app that happens to use the same block filename.
export const SAME_HANDLE_OTHER_APP_TYPE = `shopify://apps/rival-bars/blocks/${BLOCK_HANDLE}/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee`;

/** settings_data.json text with the given blocks under `current`. */
export function settingsData(blocks, { extraCurrent = {} } = {}) {
  const current = { logo_width: 90, ...extraCurrent };
  if (blocks !== undefined) current.blocks = blocks;
  return JSON.stringify({ current, presets: {} }, null, 2);
}

export const ACTIVE = settingsData({ '17878678986028907411': { type: OUR_TYPE, disabled: false, settings: { message: 'Free shipping' } } });
export const DISABLED = settingsData({ '17878678986028907411': { type: OUR_TYPE, disabled: true, settings: {} } });
export const NEVER = settingsData({ '9001': { type: OTHER_APP_TYPE, disabled: false, settings: {} } });
export const NO_BLOCKS = settingsData(undefined);

export function tag(id, src = `${LEGACY_SRC}?shop=x.myshopify.com`) {
  return { id: `gid://shopify/ScriptTag/${id}`, src };
}
