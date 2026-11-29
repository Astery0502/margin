import { openReader } from '../pdf/background.js';
import { activateTab, waitForTab } from '../tabs.js';
import { sourceUrl } from './urls.js';

async function send(tabId, action, source) {
  const response = await chrome.tabs.sendMessage(tabId, { type: 'pi-source-content', action, source }, { frameId: 0 });
  if (response.error) throw new Error(response.error);
  return response;
}

export async function locate(discussion) {
  let tab;
  if (discussion.source.location.kind === 'pdf') {
    tab = await openReader(discussion.sourceId);
    await waitForTab(tab.id);
  } else {
    const tabs = await chrome.tabs.query({});
    tab = tabs.find(tab => sourceUrl(tab.url) === discussion.sourceId);
    if (!tab) throw new Error('Reopen the source tab before locating this passage.');
    await activateTab(tab);
  }
  await send(tab.id, 'locate', discussion.source);
}

chrome.runtime.onInstalled.addListener(async () => {
  await chrome.storage.local.remove(['sourceViews', 'closedSourceDocuments', 'pdfReaders', 'closedPdfDocuments']);
  await chrome.contextMenus.removeAll();
  chrome.contextMenus.create({ id: 'pi-discuss-selection', title: 'Discuss selected text in Margin', contexts: ['selection'] });
  chrome.contextMenus.create({ id: 'pi-open-pdf', title: 'Open PDF in Margin', contexts: ['page', 'link'] });
});
chrome.contextMenus.onClicked.addListener((info, tab) => {
  const open = async () => {
    if (info.menuItemId === 'pi-open-pdf') return openReader(info.linkUrl || tab.url);
    if (info.menuItemId !== 'pi-discuss-selection') return;
    const response = await send(tab.id, 'selection');
    if (response.nativePdf) return openReader(tab.url);
  };
  open().catch(console.error);
});
