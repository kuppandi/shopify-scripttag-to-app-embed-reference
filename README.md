# Shopify ScriptTag to App Embed Reference

> **Check any store or your script host free:** [shearpin.dev/scripttag-checker](https://shearpin.dev/scripttag-checker) (82% of 438 Shopify case-study stores still load ScriptTags; [read the scan](https://shearpin.dev/scripttag-report)). Need the ScriptTag → App Embed migration shipped as a tested PR? Fixed $1,950 in 7 business days — **our first three clients pay after delivery**: [shearpin.dev/shopify-app-developers](https://shearpin.dev/shopify-app-developers?topic=scripttags) · [Book 15 min](https://cal.com/shearpin/15min).

Reference code and an offline test harness for moving a storefront widget from a ScriptTag to a theme app extension app embed. It covers the merchant activation step and removing the old ScriptTag safely.

## The problem

1. Since `Oct 1, 2026` apps can't create or update ScriptTags ([deprecation](https://shopify.dev/docs/apps/build/online-store/script-tag-deprecation)).
2. On `Mar 1, 2027` ScriptTags stop running on storefronts. Any widget still loaded by a ScriptTag stops appearing on that date.
3. The replacement for storefront JavaScript is an app embed block in a theme app extension. For analytics-only scripts it is a [web pixel](https://shopify.dev/docs/apps/build/marketing-analytics/build-web-pixels), which this reference does not build.
4. App embeds are **off by default after install**. Each merchant has to turn the embed on in the theme editor, and no API does it for them ([configuration](https://shopify.dev/docs/apps/build/online-store/theme-app-extensions/configuration)).
5. If the ScriptTag and the embed both run, the widget loads twice. Delete the ScriptTag only after the embed is confirmed active ([storefront guide](https://shopify.dev/docs/apps/build/online-store/script-tag-deprecation/storefront)).

## Flow

```
  ScriptTag widget (legacy/)            App embed (extensions/promo-bar-embed/)
  config from app server        ──▶     config in block settings (theme editor)
                                                     │
      per install:  read MAIN theme config/settings_data.json  (read_themes)
                    or app.extensions() in the embedded app     (no extra scope)
                                                     │
          ┌──────────────┬──────────────┬────────────┴──┬───────────────────────┐
     embed_active   embed_disabled  never_enabled     unknown       scripttag_still_present
      (nothing)    banner + email + deep link     re-check; never   (active + old tag)
                   ScriptTag kept: it still        delete           runScriptTagCleanup
                   shows the widget                                 dry run, then live
                                                     │
                       go / no-go before 2027-03-01 (planMigration)
```

## What the reference covers

| Piece | File | What it does |
| :--- | :--- | :--- |
| App embed | `extensions/promo-bar-embed/` | Promo bar as an app embed block (`target: "body"`) with 8 settings, a JS asset for dismissal and a CSS asset. No network calls. User text is escaped. |
| Before | `legacy/promo-bar-scripttag.js` | The ScriptTag version, with each old config key mapped to its block setting. For comparison only. |
| Activation | `src/activation.js` | `detectEmbedStatus` reads one theme's `settings_data.json` and returns `active`, `disabled`, `not_enabled` or `unknown`. `detectEmbedStatusForThemes` counts only the published theme. `fetchEmbedStatus` makes the Admin GraphQL `themes` + `files` call. `buildActivationDeepLink` builds the theme editor link. `planMigration` groups shops into segments, assigns actions and returns a go/no-go. |
| Cleanup | `src/scripttag-cleanup.js` | Re-reads the published theme, lists the app's ScriptTags (`scriptTags`), matches them by src host + path, and deletes them with `scriptTagDelete` only when the embed is active. Dry run by default. Re-running is a no-op. |
| Mock | `src/mock-admin-graphql.js` | In-memory Admin GraphQL covering the 3 operations above. |

### Design rules
1. **"Unknown" is never treated as active or as not enabled.** Malformed JSON, a missing `current`, an unexpected `disabled` value, `ACCESS_DENIED` or a missing published theme all return `unknown`. Unknown shops never get a delete and count as not active in the activation rate.
2. **Matching is pinned to this app.** A block type is `shopify://apps/<app>/blocks/<handle>/<uid>`, and another app can use the same handle. Detection requires `appHandle` or `extensionUid` as well as the handle.
3. **Only the published theme counts.** An embed turned on in a draft theme doesn't run on the storefront. The plan flags that case so the merchant email can say so.
4. **Deletes need three things:** a fresh read showing the embed active, a src match, and `dryRun === false` (the literal boolean). There is no match-all: an empty `legacySrcs` throws before any API call.
5. **After the cutoff, leftover tags stop blocking go.** Shopify says leftover records have no effect after `Mar 1, 2027`, so deleting them becomes housekeeping.

## Verify locally

```bash
node --test tests/*.test.js     # Node 18+, no dependencies, no network
```

33 tests in 4 files:
1. `activation.test.js`: active, disabled and never-enabled shops, another app using the same handle, 11 malformed inputs returning `unknown`, BOM and comment header, `current` given as a preset name, duplicate blocks, multiple themes, text/base64/URL file bodies, `ACCESS_DENIED`, and the exact deep link format.
2. `migration-plan.test.js`: all 5 segments and their actions, go/no-go blockers, `minActivationRate`, urgency at 30 days and after the cutoff, input from `app.extensions()`, src matching.
3. `scripttag-cleanup.test.js`: no deletes when the embed isn't active (5 setups), dry run by default (6 falsy and truthy variants), only matching tags deleted, idempotent re-run, a failed delete doesn't stop the others, pagination.
4. `extension.test.js`: TOML, schema target and assets, every setting used, legacy config fully mapped, no network calls, asset size guidance, dismissal behavior run in `node:vm`.

## Wiring it into an app

```js
// Shopify app template: admin.graphql returns a Response
const graphql = (query, variables) => admin.graphql(query, { variables }).then((r) => r.json());
const embed = { appHandle: 'your-app-handle', extensionUid: '<uid from settings_data type>', blockHandle: 'promo-bar' };

const status = await fetchEmbedStatus(graphql, embed);                 // needs read_themes
const report = await runScriptTagCleanup({ shop, graphql, embed,
  legacySrcs: ['https://cdn.example-app.com/promo-bar.js'] });       // dry run; pass dryRun: false to delete
```

## Activation rate

- No API turns an embed on. The deep link opens the theme editor with the embed toggled on, and **the merchant still has to save**. Plan for some shops never clicking.
- `planMigration` defaults to `minActivationRate: 1`, so any shop that hasn't activated produces a no-go with the count of shops that lose the widget on `Mar 1, 2027`. Set a lower bar on purpose if that is the business call.
- Disabled shops get a single, softer nudge, because the merchant may have turned the embed off on purpose.

## Limitations

- **`read_themes` is a new scope for many apps.** After you add it, each merchant has to approve it the next time they open the app ([access scopes](https://shopify.dev/docs/apps/build/authentication-authorization/app-installation/manage-access-scopes)). Until a merchant approves, `fetchEmbedStatus` returns `unknown (access_denied_read_themes)`. As a fallback, call `app.extensions()` in the embedded app (no extra scope), store the result, and pass it in as `install.embedStatus`.
- The Liquid block was not rendered against a live theme here. The tests check its schema, settings use and asset behavior, not storefront output. Run `shopify app dev` on a dev store before shipping.
- There is a gap of seconds between the activation read and the deletes. If a merchant turns the embed off in that gap, the ScriptTag is still deleted.
- When Shopify returns the file body as a short-lived URL, you have to pass a `fetchText` function. Otherwise the status is `unknown`.
- `scriptTagDelete` only sees the calling app's own tags. Admin-created custom apps can't use app extensions at all; for them, the change has to be made in the theme code (not covered).
- Scripts that only collect analytics should move to a web pixel instead (not built here).

Built by Shearpin ([shearpin.dev](https://shearpin.dev)), fixed-price Shopify and NetSuite API cutoff migrations.
