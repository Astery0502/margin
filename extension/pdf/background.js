import { readerUrl } from './urls.js';
import { documentUrlForReader, sourceUrl } from '../sources/urls.js';
import { readerCache } from './lifecycle.js';
import { activateTab } from '../tabs.js';

async function readerTab(url) {
  const canonical = sourceUrl(url);
  if (!canonical) return;
  const tabs = await chrome.tabs.query({ url: `${chrome.runtime.getURL('pdf/reader.html')}*` });
  return tabs.find(tab => documentUrlForReader(tab.url) === canonical);
}

export async function openReader(url) {
  const tab = await readerTab(url) || await chrome.tabs.create({ url: readerUrl(url), active: false });
  return activateTab(tab);
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message.type !== 'pi-pdf-cache') return;
  if (!sender.tab || sender.frameId !== 0 || !documentUrlForReader(sender.url)) { respond({ error: 'PDF cache is available only to the Margin reader.' }); return; }
  readerCache(sender.tab.id, sender.url).then(name => respond({ name }), error => respond({ error: error.message }));
  return true;
});
