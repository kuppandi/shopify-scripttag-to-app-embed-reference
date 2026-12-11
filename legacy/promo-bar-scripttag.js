// BEFORE: the ScriptTag version of the widget, kept for comparison only.
// It is not part of the extension and is never loaded by the tests.
//
// The app registered this file with a ScriptTag (src below), Shopify injected
// it on every storefront page, and the script then fetched the shop's config
// from the app's server and built the bar in the DOM.
//
//   src: https://cdn.example-app.com/promo-bar.js?shop={shop}.myshopify.com
//
// Config the app server returned (and where each key lives after the move):
//   message        -> block.settings.message       (theme editor, text)
//   link           -> block.settings.link          (theme editor, url)
//   bg             -> block.settings.background    (theme editor, color)
//   fg             -> block.settings.text_color    (theme editor, color)
//   position       -> block.settings.position      (theme editor, select)
//   pages          -> block.settings.pages         (theme editor, select)
//   dismissible    -> block.settings.dismissible   (theme editor, checkbox)
//   dismissDays    -> block.settings.dismiss_days  (theme editor, range)

(async function () {
  const shop = new URL(document.currentScript.src).searchParams.get('shop');
  const res = await fetch(`https://api.example-app.com/promo-config?shop=${encodeURIComponent(shop)}`);
  const cfg = await res.json();
  if (!cfg.message) return;
  if (cfg.pages !== 'all' && !location.pathname.startsWith(cfg.pages === 'index' ? '/' : `/${cfg.pages}s/`)) return;

  const bar = document.createElement('div');
  bar.textContent = cfg.message;
  bar.style.cssText = `position:fixed;${cfg.position}:0;left:0;right:0;background:${cfg.bg};color:${cfg.fg};text-align:center;padding:8px;z-index:9999`;
  document.body.appendChild(bar);
})();
