/**
 * ScriptTag src matching shared by the migration plan and the cleanup.
 *
 * Old ScriptTag srcs usually carry per-shop query strings
 * (`promo-bar.js?shop=x.myshopify.com`, cache busters), so we compare
 * host + path only. Anything that is not a parseable http(s) URL never matches.
 */
export function normalizeSrc(src) {
  if (typeof src !== 'string' || src.trim() === '') return null;
  const raw = src.trim().startsWith('//') ? `https:${src.trim()}` : src.trim();
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const path = url.pathname.replace(/\/+$/, '') || '/';
  return `${url.host.toLowerCase()}${path}`;
}

export function matchesLegacySrc(src, legacySrcs) {
  const target = normalizeSrc(src);
  if (!target) return false;
  return legacySrcs.some((legacy) => normalizeSrc(legacy) === target);
}
