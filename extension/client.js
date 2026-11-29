export const PiBrowser = (() => {
  const listeners = new Set();
  const viewId = Array.from(crypto.getRandomValues(new Uint32Array(4)), word => word.toString(16).padStart(8, '0')).join('');
  let windowId;
  let port;
  let retry;
  const emit = event => { for (const listener of listeners) listener(event); };
  const available = () => Boolean(chrome.runtime.id);
  const reloadError = () => Object.assign(new Error('Margin was updated. Refresh this page to reconnect. Copy any unsent question before refreshing.'), { code: 'EXTENSION_RELOADED' });

  function identifyView(message, sender, respond) {
    if (message.type === 'margin-view-present' && message.viewId === viewId && sender.url === chrome.runtime.getURL('background.js')) respond(true);
  }

  async function message(payload) {
    if (!available()) throw reloadError();
    try { return await chrome.runtime.sendMessage({ ...payload, viewId, windowId }); }
    catch (error) { throw available() ? error : reloadError(); }
  }

  async function request(action, values = {}) {
    const response = await message({ type: 'pi-sources', action, values });
    if (response.error) throw Object.assign(new Error(response.error), { code: response.code, context: response.context });
    return response.result;
  }

  function reconnect(connection) {
    if (port !== connection) return;
    port = null;
    connection.disconnect();
    clearTimeout(retry);
    if (listeners.size) retry = setTimeout(() => connect(true), 1500);
  }

  function connect(restored = false) {
    if (port || !listeners.size) return;
    clearTimeout(retry);
    if (!available()) {
      const error = reloadError();
      emit({ type: 'connection', error: error.message, code: error.code });
      return;
    }
    const connection = chrome.runtime.connect({ name: 'pi-sources/' + viewId + (windowId === undefined ? '' : '/' + windowId) });
    port = connection;
    connection.onMessage.addListener(event => { if (port === connection) emit(event); });
    connection.onDisconnect.addListener(() => reconnect(connection));
    if (restored) emit({ type: 'connection' });
  }

  return {
    bindPanelWindow(id) { windowId = id; },
    sourceChanged() {
      // Chrome snapshots the sender URL when a notification port connects.
      const previous = port;
      port = null;
      previous?.disconnect();
      connect();
    },
    message,
    request,
    get available() { return available(); },
    subscribe(listener) {
      if (!listeners.size) chrome.runtime.onMessage.addListener(identifyView);
      listeners.add(listener);
      connect();
      return () => {
        listeners.delete(listener);
        if (!listeners.size) {
          chrome.runtime.onMessage.removeListener(identifyView);
          clearTimeout(retry);
          const connection = port;
          port = null;
          connection?.disconnect();
        }
      };
    },
    async voice(action, sessionId, recordingId) {
      const response = await message({ type: 'pi-dictation', action, sessionId, recordingId });
      if (response.error) throw new Error(response.error);
      return response.result;
    },
  };
})();
