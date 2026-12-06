import { COLORS } from './config.js';

export function isEligibleTab(tab, includeGrouped = false) {
  return Number.isInteger(tab.id) && !tab.pinned && /^(?:https?:\/\/|file:\/\/\/)/i.test(tab.url ?? '')
    && (includeGrouped || tab.groupId === -1);
}

export function cleanText(value, length) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, length);
}

export function tabForModel(tab, id) {
  const url = new URL(tab.url);
  let path;
  try { path = decodeURIComponent(url.pathname); } catch { path = url.pathname; }
  const search = ['q', 'query', 'search_query', 'text', 'keyword', 'keywords', 'wd']
    .map(key => url.searchParams.get(key)).find(Boolean);
  // File titles suffice for grouping; do not expose full local directory paths.
  const site = url.protocol === 'file:' ? `local file: ${path.split('/').at(-1)}` : `${url.hostname}${path}${search ? ` — ${search}` : ''}`;
  return { id, title: cleanText(tab.title || url.hostname || path.split('/').at(-1), 180), site: cleanText(site, 180) };
}

// Balanced scanning also handles prose fences and brackets inside quoted names.
// Do not guess or repair arbitrary malformed JSON into a plausible-looking plan.
export function* extractJsonValues(text) {
  const source = String(text).replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  for (let start = 0; start < source.length; start++) {
    if (source[start] !== '[' && source[start] !== '{') continue;
    const stack = [];
    let quoted = false;
    let escaped = false;
    for (let end = start; end < source.length; end++) {
      const c = source[end];
      if (quoted) {
        if (escaped) escaped = false;
        else if (c === '\\') escaped = true;
        else if (c === '"') quoted = false;
        continue;
      }
      if (c === '"') { quoted = true; continue; }
      if (c === '[' || c === '{') stack.push(c);
      else if (c === ']' || c === '}') {
        if (stack.pop() !== (c === ']' ? '[' : '{')) break;
        if (stack.length === 0) {
          try {
            yield JSON.parse(source.slice(start, end + 1));
          } catch { /* Try the next complete JSON candidate. */ }
          break;
        }
      }
    }
  }
}

export function normalizeGroups(rawGroups, validIds) {
  const valid = new Set(validIds);
  const assigned = new Set();
  const merged = new Map();
  for (const group of rawGroups) {
    const name = cleanText(group.name, 60);
    if (!name) continue;
    const ids = group.tabIds.filter(id => Number.isInteger(id) && valid.has(id) && !assigned.has(id));
    // A repeated ID in one group is filtered below as well.
    const unique = [...new Set(ids)];
    if (!unique.length) continue;
    unique.forEach(id => assigned.add(id));
    const key = name.normalize('NFKC').toLocaleLowerCase();
    if (!merged.has(key)) merged.set(key, { name, tabIds: [] });
    merged.get(key).tabIds.push(...unique);
  }
  return { groups: [...merged.values()], missing: validIds.filter(id => !assigned.has(id)) };
}

export function decorateGroups(groups) {
  return groups.map((group, i) => ({ ...group, key: `group-${i}`, color: COLORS[i % COLORS.length] }));
}
