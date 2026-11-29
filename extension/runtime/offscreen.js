export const offscreenUrl = chrome.runtime.getURL('runtime/host.html');
const lifetimeLock = 'margin-offscreen-document';
let creating;
let idleTimer;

async function hasDocument() {
  return (await chrome.runtime.getContexts({ documentUrls: [offscreenUrl] })).length > 0;
}

async function send(type, command) {
  const reply = await chrome.runtime.sendMessage({ type, command });
  if (!reply || reply.error) throw new Error(reply?.error || 'The background task host is unavailable. Try again.');
  return reply.result;
}

// Close only between commands. Concurrent commands can still cancel or
// hand off work while a transcription is waiting for the model.
export function scheduleOffscreenRelease() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => navigator.locks.request(lifetimeLock, { ifAvailable: true }, async lock => {
    if (lock && await hasDocument() && await send('offscreen-idle')) await chrome.offscreen.closeDocument();
  }).catch(console.error), 15000);
}

export function offscreenCommand(type, command, { start = true } = {}) {
  return navigator.locks.request(lifetimeLock, { mode: 'shared' }, async () => {
    if (!await hasDocument()) {
      if (!start && !creating) return;
      creating ??= chrome.offscreen.createDocument({ url: offscreenUrl, reasons: ['WORKERS', 'USER_MEDIA'],
        justification: 'Run reading tasks and record user-requested dictation across view changes.' }).finally(() => { creating = null; });
    }
    await creating;
    try { return await send(type, command); }
    finally { scheduleOffscreenRelease(); }
  });
}

export function taskCommand(command, options) {
  return offscreenCommand('task-command', command, options);
}
