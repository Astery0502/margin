function relayResponse(body, provider, generation, port, signal) {
  const native = chrome.runtime.connect({ name: 'margin-response' });
  function close() {
    signal.removeEventListener('abort', close);
    native.disconnect();
    port.close();
  }
  signal.addEventListener('abort', close, { once: true });
  port.onmessage = close;
  native.onMessage.addListener(frame => {
    port.postMessage(frame);
    if (frame.done || frame.error) close();
  });
  native.onDisconnect.addListener(() => {
    const error = chrome.runtime.lastError?.message || 'Margin Connect disconnected.';
    port.postMessage({ error });
    close();
  });
  try { native.postMessage({ op: provider === 'deepseek' ? 'deepseek-response' : 'response', body, generation }); }
  catch (error) { port.postMessage({ error: error.message }); close(); }
}
// The offscreen document owns the worker across view changes and service worker suspension.
let worker;
let recovering;
const pending = new Map();

export function hasTaskWorker() { return Boolean(worker || recovering); }

function startWorker() {
  const lifetime = new AbortController();
  worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }) => {
    if (data.port) { relayResponse(data.responseBody, data.provider, data.generation, data.port, lifetime.signal); return; }
    if (data.event) { chrome.runtime.sendMessage({ type: 'task-event', event: data.event }).catch(console.error); return; }
    const request = pending.get(data.id);
    if (!request) return;
    pending.delete(data.id);
    if (data.error) request.reject(new Error(data.error));
    else request.resolve(data.result);
  };
  worker.onerror = event => {
    event.preventDefault();
    worker.terminate();
    worker = null;
    lifetime.abort();
    for (const request of pending.values()) request.reject(new Error(event.message || 'The task worker stopped.'));
    pending.clear();
    recovering = chrome.runtime.sendMessage({ type: 'task-host-failed' }).catch(console.error).finally(() => { recovering = null; });
  };
}

export async function runTaskCommand(command) {
  await recovering;
  if (!worker) {
    if (command.action === 'isIdle') return true;
    if (['closeSource', 'stopProvider'].includes(command.action)) return;
    startWorker();
  }
  const id = crypto.randomUUID();
  const request = Promise.withResolvers();
  pending.set(id, request);
  worker.postMessage({ id, ...command });
  return request.promise;
}
