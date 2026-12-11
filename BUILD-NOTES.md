# Build notes (2026-12-11)

Not published. No git push, repo or PR; publication waits for founder approval.

## Facts checked on shopify.dev today

| Fact | Source |
| :--- | :--- |
| "You can't create or update a script tag after October 1, 2026"; "script tags will stop running on storefronts on March 1, 2027"; Order status page cutoff Aug 26, 2026 | https://shopify.dev/docs/apps/build/online-store/script-tag-deprecation |
| Replacements: theme app extensions for storefront JS, "Build a web pixel" for analytics/conversion scripts | same page |
| Don't delete a ScriptTag until the replacement runs; running both "will load your script twice"; after Mar 1, 2027 "leftover script tag records will have no effect" | https://shopify.dev/docs/apps/build/online-store/script-tag-deprecation/storefront |
| App embed `target` is `head`, `compliance_head` or `body`; required keys `name` and `target`; optional `settings`, `javascript`, `stylesheet`, `enabled_on`/`disabled_on`, `available_if`, ... | https://shopify.dev/docs/apps/build/online-store/theme-app-extensions/configuration |
| `shopify.extension.toml`: `name = "..."` and `type = "theme"` | same page |
| `javascript` loads as `<script async>` in `<head>` and `stylesheet` as `<link rel="stylesheet">`, each only once | same page |
| Size guidance: JS under 10 KB and CSS under 100 KB (compressed, suggested); 100 KB of Liquid in total (enforced) | same page |
| "By default, app embed blocks are deactivated after an app is installed." | same page |
| Deep link: `https://<myshopifyDomain>/admin/themes/current/editor?context=apps&template={template}&activateAppId={api_key}/{handle}`; template is optional (`product`, `collection`, `article`, `blog`; index when omitted); "`uuid` is deprecated. Use `api_key` instead." | same page |
| The block is added to `settings_data.json` only after the first enable; if turned off later it stays with `disabled: true`; its type is `shopify://apps/<app_name>/blocks/<block_name>/<unique_ID>` | same page |
| `app.extensions()` returns activation status on the published theme with no extra scopes; backend check reads `settings_data.json` with `read_themes` | same page, plus https://shopify.dev/docs/api/app-home/apis/app (`active` / `available` / `unavailable`) |
| Backend check reads the published theme's `config/settings_data.json` and needs `read_themes`; then delete with `scriptTagDelete` | https://shopify.dev/docs/apps/build/online-store/theme-app-extensions/migrate |
| `themes(first:, roles: [MAIN])` returns the published theme; needs `read_themes` | https://shopify.dev/docs/api/admin-graphql/latest/queries/themes |
| `OnlineStoreTheme.files(filenames:, first:)`; body is a union of `OnlineStoreThemeFileBodyText.content`, `...Base64.contentBase64` and `...Url.url` (short-lived) | https://shopify.dev/docs/api/admin-graphql/latest/objects/OnlineStoreTheme · .../objects/OnlineStoreThemeFileBodyText · .../OnlineStoreThemeFileBodyBase64 · .../OnlineStoreThemeFileBodyUrl |
| `scriptTags(first, after, src, query)` with `edges { node { id src displayScope ... } } pageInfo`; `read_script_tags` | https://shopify.dev/docs/api/admin-graphql/latest/queries/scriptTags · .../objects/ScriptTag |
| `scriptTagDelete(id:)` returns `deletedScriptTagId` and `userErrors`; needs `write_script_tags`; looks the ID up only among the app's own tags | https://shopify.dev/docs/api/admin-graphql/latest/mutations/scriptTagDelete |
| When scopes are added, "Merchants are prompted to approve the updated access scopes when they open your app." | https://shopify.dev/docs/apps/build/authentication-authorization/app-installation/manage-access-scopes |
| Web pixels "run on the online store and collect behavioral data" (sandboxed, `runtime_context` strict) | https://shopify.dev/docs/apps/build/marketing-analytics/build-web-pixels |

API version shown on the reference pages: `2026-10`.

## Not verified (handled defensively)
- **Comment header at the top of `settings_data.json`:** no docs page states it. The parser accepts a leading `/* */` block and a BOM either way.
- **`current` as a preset-name string:** this is what Dawn's source file uses (`"current": "Dawn"`, checked on GitHub). Docs don't say whether this happens on a store after the editor saves. The code resolves it through `presets`.
- **Whether `scriptTagDelete` still works after Oct 1, 2026:** the mutation page has no deprecation note, and the storefront guide still tells apps to delete with it. Not tested live.
- **`nodes` on the `themes` and `files` connections:** the themes page's second example uses `nodes`; the files connection is assumed to match. Check once against a dev store.
- **The `ACCESS_DENIED` error code for a missing `read_themes`:** this is the usual Admin GraphQL code. Any other GraphQL error still returns `unknown`.

## What is mocked
- The entire Admin GraphQL API (`src/mock-admin-graphql.js`): `themes`/`files` (text, base64 and URL bodies, errors), `scriptTags` (pagination) and `scriptTagDelete` (success, not found, simulated failure). Response shapes follow the pages above.
- The browser for `assets/promo-bar.js`: a stub `document` and `localStorage` run in `node:vm`.
- The Liquid block is **not rendered**. The tests parse its schema and check it against the markup and assets. The storefront output still needs a `shopify app dev` run on a dev store.

## Test output (`node --test tests/*.test.js`, Node v24.22.3)

```
✔ detect: enabled block is active; `disabled` absent also counts as active
✔ detect: block kept with disabled: true is "disabled", not "not_enabled"
✔ detect: missing block, missing blocks key, and other apps' blocks are "not_enabled"
✔ detect: matching pinned by extensionUid alone or appHandle alone
✔ detect: malformed input is "unknown", never "not_enabled" or "active"
✔ detect: tolerates BOM, leading comment header, and JSON-escaped slashes in block type
✔ detect: `current` given as a preset name resolves to that preset
✔ detect: duplicate blocks, one disabled and one enabled, report active with the enabled id
✔ themes: only the published (MAIN) theme counts; draft activations are reported separately
✔ fetchEmbedStatus: reads settings_data.json from text, base64, and URL bodies
✔ fetchEmbedStatus: missing read_themes, API failure, and no main theme are "unknown"
✔ deep link: exact documented format, api_key + handle, "/" not encoded
✔ deep link: rejects custom domains, URLs, bad handles, and undocumented templates
✔ extension: toml declares a theme extension; block file name is the deep-link handle
✔ extension: schema is a valid app embed (target head|compliance_head|body) with existing assets
✔ extension: settings are well-formed and every one is used by the markup (and vice versa)
✔ extension: every key the old ScriptTag config had maps to a block setting
✔ extension: no network calls in the embed; assets within documented size guidance
✔ asset: dismiss hides the bar and remembers it for dismiss_days; storage errors are safe
✔ asset: waits for DOMContentLoaded when loaded before the body block is parsed
✔ plan: segments installs and assigns actions
✔ plan: go only when every shop is active and no ScriptTag is left
✔ plan: minActivationRate lets the app owner set the bar explicitly
✔ plan: urgency rises inside 30 days; after the cutoff leftover tags stop blocking
✔ plan: accepts app.extensions()-derived status, multi-theme input, and flags bad input
✔ src matching: host + path, ignores query strings, rejects other hosts and non-URLs
✔ cleanup: never deletes while the embed is not active (never enabled, disabled, malformed, no access, no theme)
✔ cleanup: embed enabled only on an unpublished theme does not unlock deletion
✔ cleanup: dry run is the default and anything but literal false stays a dry run
✔ cleanup: live run deletes only matching tags, and a second run is a no-op
✔ cleanup: a failed delete is reported and does not stop the others
✔ cleanup: refuses to run without an explicit src list (no match-all)
✔ listScriptTags: follows pagination and stops on a stuck cursor
ℹ tests 33  ℹ pass 33  ℹ fail 0
```

## Do the tests catch bugs?
Eight deliberate bugs were applied to a temporary copy, one at a time, and the suite run against each. Every one made at least one test fail:
- cleanup allowing `disabled` or `not_enabled` shops (2 failing)
- a falsy `dryRun` going live (1)
- loose `disabled` parsing (1)
- dropping the app-handle pin (1)
- treating `blocks: null` as not enabled (1)
- counting any theme instead of only MAIN (2)
- matching by host only (5)
- building the deep link with `URLSearchParams`, which encodes the `/` (2)

The app-handle pin and `blocks: null` bugs passed the first version of the suite; tests were added for both.
