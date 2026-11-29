export function sourceUrl(value) {
  const url = URL.parse(value);
  if (!url || !['http:', 'https:', 'file:'].includes(url.protocol)) return null;
  url.hash = '';
  return url.href;
}

export function documentUrlForReader(url) {
  const target = URL.parse(url);
  if (!target || target.origin + target.pathname !== chrome.runtime.getURL('pdf/reader.html')) return null;
  return sourceUrl(target.searchParams.get('url'));
}

export function tabSource(tab) {
  return documentUrlForReader(tab?.url) || sourceUrl(tab?.url);
}

// The frame URL may still identify the initial history entry after pushState.
// Only the active top-level web document can follow its tab to a same-origin URL.
export function viewSource(sender) {
  if (sender.frameId !== 0 || sender.documentLifecycle !== 'active') return null;
  const frame = tabSource(sender);
  const current = tabSource(sender.tab);
  if (!frame || !current) return null;
  if (frame === current) return frame;
  const initialUrl = new URL(sender.url);
  const tabUrl = new URL(sender.tab.url);
  return ['https:', 'http:'].includes(initialUrl.protocol) && initialUrl.origin === tabUrl.origin ? current : null;
}
