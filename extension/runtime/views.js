export const isPanel = sender => sender.url === chrome.runtime.getURL('sidepanel.html');

// Native side panels may lack a Chrome document ID.
export function viewOwner(sender, viewId) {
  return sender.documentId || (isPanel(sender) && /^[a-f0-9]{32}$/.test(viewId) ? 'panel/' + viewId : null);
}
