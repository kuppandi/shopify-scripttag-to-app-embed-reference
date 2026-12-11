/**
 * In-memory stand-in for the Shopify GraphQL Admin API, covering only the three
 * operations this reference sends (themes/files, scriptTags, scriptTagDelete).
 * Response shapes follow the shopify.dev reference pages cited in BUILD-NOTES.md.
 * No network.
 */
export function createMockAdmin({
  mainTheme = null, // { id, name, settingsData, bodyKind?: 'text' | 'base64' | 'url' }
  scriptTags = [],
  pageSize = 100,
  themesErrors = null,
  failDeleteFor = new Set() // ScriptTag IDs whose delete returns a userError
} = {}) {
  const tags = scriptTags.map((t) => ({ displayScope: 'ONLINE_STORE', ...t }));
  const calls = [];

  async function graphql(query, variables = {}) {
    if (query.includes('scriptTagDelete')) {
      calls.push({ op: 'scriptTagDelete', variables });
      if (failDeleteFor.has(variables.id)) {
        return { data: { scriptTagDelete: { deletedScriptTagId: null, userErrors: [{ field: ['id'], message: 'Simulated failure' }] } } };
      }
      const idx = tags.findIndex((t) => t.id === variables.id);
      if (idx === -1) {
        return { data: { scriptTagDelete: { deletedScriptTagId: null, userErrors: [{ field: ['id'], message: 'Script tag does not exist' }] } } };
      }
      tags.splice(idx, 1);
      return { data: { scriptTagDelete: { deletedScriptTagId: variables.id, userErrors: [] } } };
    }

    if (query.includes('scriptTags(')) {
      calls.push({ op: 'scriptTags', variables });
      const start = variables.after ? Number(variables.after) : 0;
      const slice = tags.slice(start, start + pageSize);
      const next = start + slice.length;
      return {
        data: {
          scriptTags: {
            edges: slice.map((node) => ({ node: { ...node } })),
            pageInfo: { hasNextPage: next < tags.length, endCursor: slice.length ? String(next) : null }
          }
        }
      };
    }

    if (query.includes('themes(')) {
      calls.push({ op: 'themes', variables });
      if (themesErrors) return { errors: themesErrors };
      if (!mainTheme) return { data: { themes: { nodes: [] } } };
      const content = typeof mainTheme.settingsData === 'string' ? mainTheme.settingsData : JSON.stringify(mainTheme.settingsData);
      const body =
        mainTheme.bodyKind === 'base64'
          ? { contentBase64: Buffer.from(content, 'utf8').toString('base64') }
          : mainTheme.bodyKind === 'url'
            ? { url: 'https://cdn.example.invalid/short-lived/settings_data.json' }
            : { content };
      return {
        data: {
          themes: {
            nodes: [{
              id: mainTheme.id,
              name: mainTheme.name ?? 'Live theme',
              role: 'MAIN',
              files: { nodes: [{ filename: 'config/settings_data.json', body }] }
            }]
          }
        }
      };
    }

    throw new Error(`mock admin: unhandled query ${query.slice(0, 60)}`);
  }

  return {
    graphql,
    calls,
    deleteCalls: () => calls.filter((c) => c.op === 'scriptTagDelete'),
    remainingScriptTags: () => tags.map((t) => ({ ...t })),
    setMainTheme: (theme) => {
      mainTheme = theme;
    }
  };
}
