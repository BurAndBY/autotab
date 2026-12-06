function titleUrl(tab) {
  try { return new URL(tab.title); } catch { return null; }
}

function host(tab) {
  try { return new URL(/^\w+:\/\//.test(tab.site) ? tab.site : `https://${tab.site}`).hostname.replace(/^www\./, ''); }
  catch { return ''; }
}

const words = text => [...new Set(String(text).normalize('NFKC').toLocaleLowerCase().match(/[\p{L}][\p{L}\p{N}-]{2,}/gu) ?? [])];

export function hasNoTopicEvidence(tab) {
  const title = String(tab.title ?? '').trim();
  if (!title || /^(?:https?:\/\/)?(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?\/?$/.test(title)) return true;
  if (/^[\d_\s().-]+\.pdf$/i.test(title)) return true;
  const url = titleUrl(tab);
  if (!url) return false;
  if (url.pathname.endsWith('/')) return true;
  if (/adsystem|doubleclick|googlesyndication|ads\.|tracker|pixel/i.test(url.hostname)) return true;
  const segments = url.pathname.split('/').filter(Boolean);
  return url.search.length > 20 && segments.every(segment => segment.length <= 5 || /^[a-z0-9_-]{20,}$/i.test(segment));
}

export function relatedTitles(tab, allTabs) {
  const terms = words(tab.title);
  const urlLike = !!titleUrl(tab) || /^[\w.-]+\.[a-z]{2,}\//i.test(tab.title);
  if (!urlLike && terms.length > 3) return [];
  const hostname = host(tab);
  return allTabs.filter(other => other.id !== tab.id && !hasNoTopicEvidence(other))
    .map(other => {
      const otherWords = urlLike ? null : new Set(words(other.title));
      const shared = otherWords ? terms.filter(word => otherWords.has(word)).length : 0;
      return { title: other.title, score: (urlLike && hostname && host(other) === hostname ? 5 : 0) + shared };
    }).filter(other => other.score > 0).sort((a, b) => b.score - a.score).slice(0, 3).map(other => other.title);
}
