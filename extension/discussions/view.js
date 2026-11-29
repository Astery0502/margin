// An isolated content script needs an extension URL to load its packaged editor.
export function loadConversation() {
  return import(chrome.runtime.getURL('conversation.js'));
}
