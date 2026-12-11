// Promo bar app embed: dismiss handling only. Rendering and settings live in
// blocks/promo-bar.liquid. Shopify loads this file with <script async> in the
// <head> when the embed is on the page, so it may run before the block's HTML
// (target "body") is parsed; init() waits for the DOM in that case.
// No network calls: state is one localStorage key per bar message.
(function () {
  var DAY_MS = 24 * 60 * 60 * 1000;

  function init() {
    var bar = document.getElementById('sp-promo-bar');
    if (!bar || bar.getAttribute('data-sp-ready') === '1') return;
    bar.setAttribute('data-sp-ready', '1');

    var key = bar.getAttribute('data-dismiss-key');
    var days = Number(bar.getAttribute('data-dismiss-days')) || 7;

    try {
      if (Number(window.localStorage.getItem(key)) > Date.now()) bar.hidden = true;
    } catch (e) {
      // Storage blocked (private mode, cookie settings): keep the bar visible.
    }

    var close = bar.querySelector('.sp-promo-bar__close');
    if (!close) return;
    close.addEventListener('click', function () {
      bar.hidden = true;
      try {
        window.localStorage.setItem(key, String(Date.now() + days * DAY_MS));
      } catch (e) {
        // Hidden for this page view only.
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
