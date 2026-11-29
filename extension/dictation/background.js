import { offscreenCommand } from '../runtime/offscreen.js';
import { dictationLanguage } from './language.js';

const permissionPage = chrome.runtime.getURL('dictation/permission.html');
const permissionLock = operation => navigator.locks.request('margin-microphone-permission', operation);
const getRequest = async () => (await chrome.storage.session.get('microphoneRequest')).microphoneRequest;
async function command(data) {
  const start = data.action === 'start';
  if (start) data.language = await dictationLanguage();
  return offscreenCommand('voice-command', data, { start });
}
const idle = () => ({ state: 'idle', sessionId: null });

async function clearRequest(pending, close) {
  await chrome.storage.session.remove('microphoneRequest');
  if (close) await chrome.tabs.remove(pending.tabId).catch(() => {});
}

export async function voice(action, sessionId, sourceId, sender, recordingId, notify, view) {
  const { owner } = view;
  if (!sessionId) throw new Error('Select a discussion before recording.');
  if (!owner) throw new Error('This view has no recording identifier.');
  const permissionReply = sender.url?.split('?')[0] === permissionPage;
  if (permissionReply || ['start', 'cancel', 'status'].includes(action)) {
    return permissionLock(async () => {
      const pending = await getRequest();
      if (permissionReply) {
        if (!pending || pending.tabId !== sender.tab.id || pending.sessionId !== sessionId) throw new Error('The recording request expired.');
        if (!['start', 'cancel'].includes(action)) throw new Error('Unknown permission response.');
        await clearRequest(pending, false);
        if (action === 'cancel') {
          notify({ type: 'dictation', ...idle(), owner: pending.owner, sourceId: pending.sourceId });
          return idle();
        }
        try { return await command({ action, sessionId, sourceId: pending.sourceId, owner: pending.owner }); }
        catch (error) {
          notify({ type: 'dictation', ...idle(), sessionId, owner: pending.owner, sourceId: pending.sourceId, error: error.message });
          throw error;
        }
      }
      if (!sourceId) throw new Error('Open the original draft to record.');
      if (pending) {
        const owns = pending.owner === owner && pending.sourceId === sourceId && pending.sessionId === sessionId;
        if (action === 'status') return owns ? { state: 'permission', sessionId } : idle();
        if (!owns) throw new Error('Finish the current microphone request first.');
        if (action === 'cancel') { await clearRequest(pending, true); return idle(); }
        await chrome.tabs.update(pending.tabId, { active: true });
        return { state: 'permission', sessionId };
      }
      if (action === 'start') await rememberView(view);
      const result = await command({ action, sessionId, sourceId, owner });
      if (!result?.permissionRequired) return result || idle();
      const tab = await chrome.tabs.create({ url: permissionPage + '?sessionId=' + encodeURIComponent(sessionId) });
      await chrome.storage.session.set({ microphoneRequest: { tabId: tab.id, sessionId, sourceId, owner } });
      return { state: 'permission', sessionId };
    });
  }
  return command({ action, sessionId, sourceId, owner, recordingId });
}

// The worker can sleep between microphone permission, recording and delivery.
// Keep the address of each participating view until that document disappears.
const viewsKey = 'dictationViews';
const viewsReady = chrome.storage.session.get(viewsKey).then(data => new Map(Object.entries(data[viewsKey] || {})));
async function rememberView(view) {
  const views = await viewsReady;
  if (views.has(view.owner)) return;
  await chrome.storage.session.set({ [viewsKey]: { ...Object.fromEntries(views), [view.owner]: view } });
  views.set(view.owner, view);
}

async function releaseView(view) {
  const pending = await getRequest();
  if (pending?.owner === view.owner) await clearRequest(pending, true);
  await command({ action: 'releaseView', owner: view.owner });
  const views = await viewsReady;
  const saved = Object.fromEntries(views);
  delete saved[view.owner];
  await chrome.storage.session.set({ [viewsKey]: saved });
  views.delete(view.owner);
}

async function checkView(view) {
  const views = await viewsReady;
  const message = { type: 'margin-view-present', viewId: view.viewId };
  const ping = view.tabId == null ? chrome.runtime.sendMessage(message)
    : chrome.tabs.sendMessage(view.tabId, message, { documentId: view.documentId });
  if (await ping.catch(() => false)) return;
  await permissionLock(async () => { if (views.get(view.owner) === view) await releaseView(view); });
}

export async function recordingViewDisconnected(owner) {
  const views = await viewsReady;
  const view = views.get(owner);
  if (view) await checkView(view);
}

viewsReady.then(views => Promise.all([...views.values()].map(checkView))).catch(console.error);

export function discardInput(owner, sessionId) {
  if (!sessionId) return;
  return permissionLock(async () => {
    if (!(await viewsReady).has(owner)) return;
    const pending = await getRequest();
    if (pending?.owner === owner && pending.sessionId === sessionId) await clearRequest(pending, true);
    await command({ action: 'releaseView', owner, sessionId });
  });
}

export function microphoneTabClosed(tabId, notify) {
  return permissionLock(async () => {
    for (const view of (await viewsReady).values()) if (view.tabId === tabId) await releaseView(view);
    const pending = await getRequest();
    if (pending?.tabId !== tabId) return;
    await clearRequest(pending, false);
    notify({ type: 'dictation', ...idle(), sourceId: pending.sourceId, owner: pending.owner });
  });
}

export function transferVoice(sessionId, sourceId, fromOwner, view) {
  const { owner } = view;
  return permissionLock(async () => {
    if (!(await viewsReady).has(fromOwner)) return;
    const pending = await getRequest();
    await rememberView(view);
    if (pending?.sessionId === sessionId && pending.owner === fromOwner) {
      await chrome.storage.session.set({ microphoneRequest: { ...pending, owner } });
    }
    await command({ action: 'handoff', sessionId, sourceId, fromOwner, owner });
  });
}

export function discardVoice(sourceId, ids) {
  return permissionLock(async () => {
    const pending = await getRequest();
    if (pending?.sourceId === sourceId && (!ids || ids.includes(pending.sessionId))) await clearRequest(pending, true);
    await command({ action: 'discard', sourceId, ids });
  });
}
