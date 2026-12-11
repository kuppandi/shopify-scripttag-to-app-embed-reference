import { EMBED_STATUS, fetchEmbedStatus } from './activation.js';
import { matchesLegacySrc } from './legacy-src.js';

/** Lists this app's ScriptTags (needs read_script_tags). Shapes from the GraphQL Admin API docs. */
export const SCRIPT_TAGS_QUERY = `#graphql
query LegacyScriptTags($after: String) {
  scriptTags(first: 100, after: $after) {
    edges {
      node { id src displayScope }
    }
    pageInfo { hasNextPage endCursor }
  }
}`;

/** Deletes one ScriptTag (needs write_script_tags). Shopify only looks the ID up among the app's own tags. */
export const SCRIPT_TAG_DELETE_MUTATION = `#graphql
mutation ScriptTagDelete($id: ID!) {
  scriptTagDelete(id: $id) {
    deletedScriptTagId
    userErrors { field message }
  }
}`;

export async function listScriptTags(graphql, { maxPages = 50 } = {}) {
  const tags = [];
  let after = null;
  for (let page = 0; page < maxPages; page += 1) {
    const res = await graphql(SCRIPT_TAGS_QUERY, { after });
    if (Array.isArray(res?.errors) && res.errors.length > 0) {
      throw new Error(`scriptTags query failed: ${res.errors.map((e) => e?.message).join('; ')}`);
    }
    const conn = res?.data?.scriptTags;
    if (!conn || !Array.isArray(conn.edges)) throw new Error('scriptTags query returned no connection');
    for (const edge of conn.edges) if (edge?.node) tags.push(edge.node);
    if (!conn.pageInfo?.hasNextPage) return tags;
    if (!conn.pageInfo.endCursor || conn.pageInfo.endCursor === after) throw new Error('scriptTags pagination cursor did not advance');
    after = conn.pageInfo.endCursor;
  }
  throw new Error(`scriptTags listing exceeded ${maxPages} pages`);
}

/**
 * Pure plan: which tags would be deleted. Deletion is allowed only when the embed
 * is confirmed active on the published theme; otherwise the ScriptTag is still
 * what shows the widget, and deleting it removes the widget from the storefront.
 */
export function planScriptTagCleanup({ scriptTags, legacySrcs, embedStatus }) {
  if (!Array.isArray(legacySrcs) || legacySrcs.length === 0) {
    throw new TypeError('legacySrcs must list the old ScriptTag src URL(s); refusing to match every tag');
  }
  const matched = [];
  const kept = [];
  for (const tag of scriptTags ?? []) {
    if (matchesLegacySrc(tag?.src, legacySrcs)) matched.push({ id: tag.id, src: tag.src });
    else kept.push({ id: tag?.id, src: tag?.src, reason: 'src_not_matched' });
  }
  const allowed = embedStatus?.status === EMBED_STATUS.ACTIVE;
  return {
    allowed,
    blockedReason: allowed ? null : `embed_not_active (${embedStatus?.status ?? 'missing'}${embedStatus?.reason ? `: ${embedStatus.reason}` : ''})`,
    toDelete: allowed ? matched : [],
    waiting: allowed ? [] : matched,
    kept
  };
}

/**
 * Safe removal for ONE shop:
 *   1. read the published theme now (not a cached plan) and confirm the embed is active
 *   2. list the app's ScriptTags and match by src (host + path)
 *   3. dry run unless dryRun === false; then delete matched tags one by one
 * Re-running is a no-op once the tags are gone. Per-tag errors are reported, not thrown.
 *
 * @param {{ shop: string, graphql: Function, embed: object, legacySrcs: string[],
 *           dryRun?: boolean, fetchText?: Function }} args
 */
export async function runScriptTagCleanup({ shop, graphql, embed, legacySrcs, dryRun = true, fetchText }) {
  if (typeof graphql !== 'function') throw new TypeError('graphql client function is required');
  if (!Array.isArray(legacySrcs) || legacySrcs.length === 0) {
    throw new TypeError('legacySrcs must list the old ScriptTag src URL(s); refusing to match every tag');
  }
  // Only the literal boolean false turns on deletes; undefined, 0, "false" all stay dry runs.
  const live = dryRun === false;

  const embedStatus = await fetchEmbedStatus(graphql, embed, { fetchText });
  const scriptTags = await listScriptTags(graphql);
  const plan = planScriptTagCleanup({ scriptTags, legacySrcs, embedStatus });

  const report = {
    shop,
    mode: live ? 'live' : 'dry-run',
    embedStatus,
    blockedReason: plan.blockedReason,
    planned: plan.toDelete,
    waiting: plan.waiting,
    kept: plan.kept,
    deleted: [],
    failed: []
  };
  if (!plan.allowed || !live) return report;

  for (const tag of plan.toDelete) {
    try {
      const res = await graphql(SCRIPT_TAG_DELETE_MUTATION, { id: tag.id });
      const payload = res?.data?.scriptTagDelete;
      const errors = [...(res?.errors ?? []), ...(payload?.userErrors ?? [])];
      if (errors.length > 0) report.failed.push({ ...tag, error: errors.map((e) => e?.message).join('; ') });
      else if (payload?.deletedScriptTagId) report.deleted.push({ ...tag, deletedScriptTagId: payload.deletedScriptTagId });
      else report.failed.push({ ...tag, error: 'no deletedScriptTagId returned' });
    } catch (err) {
      report.failed.push({ ...tag, error: err?.message ?? String(err) });
    }
  }
  return report;
}
