import { nativeHost, nativeCommand } from './providers/native.js';
import { directories } from './providers/grant.js';
import { authorizeModel } from './providers/catalog.js';
import { voice, discardVoice, discardInput, transferVoice, microphoneTabClosed, recordingViewDisconnected } from './dictation/background.js';
import { locate } from './sources/background.js';
import { sourceUrl, tabSource, viewSource } from './sources/urls.js';
import * as store from './discussions/store.js';
import { panelState, forgetDiscussions } from './sidepanel/state.js';
import { offscreenUrl, offscreenCommand, taskCommand, scheduleOffscreenRelease } from './runtime/offscreen.js';
import { executionSettings, modelOptions } from './agents/settings.js';
import { isPanel, viewOwner } from './runtime/views.js';
import { sourceLifecycle } from './lifecycle.js';

const storageReady = chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
const ports = new Map();

let nextCapture = 0;
let captureQueue = Promise.resolve();
function notify(event) {
  for (const [port, view] of ports) {
    if (event.windowId !== undefined && view.windowId !== event.windowId) continue;
    if (event.owner && event.owner !== view.owner) continue;
    if (event.type !== 'account-changed' && !isPanel(port.sender) && view.sourceId !== event.sourceId) continue;
    try { port.postMessage(event); }
    catch (error) {
      // One failed delivery must not prevent the remaining views from receiving the event.
      ports.delete(port);
      port.disconnect();
      console.warn('Margin view notification failed:', event.type, error.message);
    }
  }
}

async function recoverTasks() {
  for (const sourceId of await store.recoverInterrupted()) notify({ type: 'sessions', sourceId });
}
const resumed = offscreenCommand('has-task-worker', undefined, { start: false }).then(exists => exists || recoverTasks());

const retention = sourceLifecycle(async sourceId => {
  await taskCommand({ action: 'closeSource', sourceId }, { start: false });
  await discardVoice(sourceId);
  const result = await store.remove({ sourceId, wholePage: true, closing: true });
  await forget(result.groups.get(sourceId) || [], sourceId);
  notify({ type: 'source-closed', sourceId });
});
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });

function capture(tab) {
  const result = captureQueue.then(async () => {
    const delay = nextCapture - performance.now();
    if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay));
    const [active] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
    if (active?.id !== tab.id) throw new Error('Return to the source tab to capture an image.');
    nextCapture = performance.now() + 1000 / chrome.tabs.MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND;
    return chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
  });
  captureQueue = result.catch(() => {});
  return result;
}

async function forget(ids, sourceId) {
  if (!ids.length) return;
  await forgetDiscussions(ids);
  notify({ type: 'removed', discussionIds: ids, sourceId });
}

async function handle(action, values, sender, view, windowId) {
  if (action === 'panel') {
    const opening = chrome.sidePanel.open({ windowId: sender.tab.windowId });
    await opening;
    if (values.discussionId) {
      const session = await store.get(values.discussionId);
      if (session.sourceId !== viewSource(sender)) throw new Error('The source page has changed.');
      const handoffId = await panelState(windowId).handoff(session.id, values.input, view.owner);
      notify({ type: 'panel-session', discussionId: session.id, windowId, handoffId });
    }
    return;
  }
  await resumed;
  await storageReady;
  if (['browse', 'matchingDiscussionIds', 'snapshot', 'activate', 'panelInput', 'acceptPanelInput', 'storage', 'archivePage', 'clearPageFiles', 'deleteDiscussions', 'deletePage', 'exportPage'].includes(action) && !isPanel(sender)) throw new Error('Open the side panel to browse discussions.');
  if (action === 'inputDiscard') return discardInput(view.owner, values.discussionId);
  const sourceId = viewSource(sender);
  if (['list', 'prepareDiscussion'].includes(action) && (!sourceId || sourceId !== (values.sourceId || values.source?.id))) throw new Error('The source page has changed.');
  if (['storage', 'archivePage', 'clearPageFiles', 'exportPage', 'deletePage'].includes(action) && !sourceUrl(values.sourceId)) throw new Error('Choose a source page first.');
  if (action === 'detail') {
    const detail = await store.detail(values.discussionId, values.cursor);
    if (!isPanel(sender) && detail.sourceId !== sourceId) throw new Error('This discussion belongs to another source.');
    return detail;
  }
  const session = values.discussionId && !values.discussionId.startsWith('draft:') ? await store.get(values.discussionId) : null;
  if (session && !isPanel(sender) && sourceId !== session.sourceId) throw new Error('This discussion belongs to another source.');
  switch (action) {
    case 'modelPreview': return modelOptions('preview');
    case 'identifier': return crypto.randomUUID();
    case 'list': return store.list(sourceId);
    case 'prepareDiscussion': return store.prepareDiscussion(values.source);
    case 'get': return session;
    case 'locate': return locate(session);
    case 'edit': {
      const result = await store.edit(session.id, { archived: values.archived });
      notify({ type: 'sessions', sourceId: result.sourceId, change: { discussionId: result.id, sourceId: result.sourceId } });
      return result;
    }
    case 'connectAccount': {
      const source = sender.tab || (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
      await chrome.tabs.create({ url: chrome.runtime.getURL('connect.html?choose#passage'), openerTabId: source?.id, windowId: source?.windowId });
      return;
    }
    case 'models': return modelOptions();
    case 'model': {
      const settings = await executionSettings(values.agentId ? values : { ...session, ...values });
      const result = await store.edit(session.id, settings, values.settingsRevision ?? session.settingsRevision);
      notify({ type: 'sessions', sourceId: session.sourceId });
      return result;
    }
    case 'capabilities': return { dictation: true };
    case 'dictationStatus': return { ready: true };
    case 'captureImage': return capture(sender.tab);
    case 'snapshot': return panelState(windowId).snapshot();
    case 'relate':
      await panelState(windowId).relate(session.id);
      notify({ type: 'related', discussionId: session.id, windowId });
      return;
    case 'activate': return panelState(windowId).activate(session.id);
    case 'panelInput': return panelState(windowId).input(session.id, values.handoffId);
    case 'acceptPanelInput':
      return panelState(windowId).accept(session.id, values.handoffId, fromOwner => transferVoice(session.id, session.sourceId, fromOwner, view));
    case 'settings': return chrome.runtime.openOptionsPage();
    case 'browse': return store.browse(values);
    case 'matchingDiscussionIds': return store.matchingDiscussionIds(values);
    case 'storage': return store.storage(values.sourceId);
    case 'exportPage': return store.exportPage(values.sourceId);
    case 'clearPageFiles': return store.clearFiles(values.sourceId);
    case 'archivePage':
      await store.archivePage(values.sourceId, values.archived);
      notify({ type: 'sessions', sourceId: values.sourceId });
      return;
    case 'deletePage':
    case 'deleteDiscussions': {
      const result = await store.remove({ ...values, wholePage: action === 'deletePage', closing: false });
      for (const [sourceId, ids] of result.groups) {
        await discardVoice(sourceId, ids);
        await forget(ids, sourceId);
      }
      return { count: result.count };
    }
    case 'create':
      return retention.perform(sourceId, async () => {
        const settings = await executionSettings(values);
        const tab = await chrome.tabs.get(sender.tab.id);
        if (!sourceId || values.source?.id !== sourceId || sourceUrl(values.source.url) !== sourceId || sourceId !== tabSource(tab)) throw new Error('Open the source page to start a discussion.');
        const discussion = await store.createDiscussion({ ...values, settings }, tab.id);
        notify({ type: 'sessions', sourceId });
        // A close between validation and commit may have seen no owner yet.
        if (!await chrome.tabs.get(tab.id).catch(() => null)) retention.closed(tab.id).catch(console.error);
        return discussion;
      });
    case 'send': {
      const authorization = await authorizeModel(session.model);
      if (values.images?.length && !authorization.authorizedModel.input.includes('image')) {
        throw Object.assign(new Error('Choose a model that supports images before sending.'), { code: 'MODEL_UNAVAILABLE' });
      }
      return retention.perform(session.sourceId, () => taskCommand({ action, discussionId: session.id, values: { ...values, settingsRevision: values.settingsRevision ?? session.settingsRevision, ...authorization } }));
    }
    case 'stop':
    case 'interaction':
      return retention.perform(session.sourceId, () => taskCommand({ action, discussionId: session.id, values }));
    case 'fork': {
      const branch = await retention.perform(session.sourceId, () => store.fork(session.id));
      notify({ type: 'sessions', sourceId: session.sourceId });
      return branch;
    }
    default: throw new Error('This operation is unavailable.');
  }
}

chrome.runtime.onConnect.addListener(port => {
  if (port.name === 'margin-response' && port.sender.url === offscreenUrl) {
    const native = chrome.runtime.connectNative(nativeHost);
    port.onMessage.addListener(request => {
      if (!['response', 'deepseek-response'].includes(request.op)) { port.disconnect(); native.disconnect(); return; }
      try { native.postMessage(nativeCommand(request.op, request)); } catch (error) { port.postMessage({ error: error.message }); native.disconnect(); }
    });
    native.onMessage.addListener(frame => port.postMessage(frame));
    port.onDisconnect.addListener(() => native.disconnect());
    native.onDisconnect.addListener(() => {
      const error = chrome.runtime.lastError?.message;
      if (error) { try { port.postMessage({ error }); } catch {} }
      port.disconnect();
    });
    return;
  }
  const match = /^pi-sources\/([0-9a-f]{32})(?:\/(\d+))?$/.exec(port.name);
  if (!match) return;
  const windowId = isPanel(port.sender) ? port.sender.tab?.windowId ?? Number(match[2]) : undefined;
  const owner = viewOwner(port.sender, match[1]);
  ports.set(port, { owner, windowId, sourceId: viewSource(port.sender) });
  port.onDisconnect.addListener(() => {
    ports.delete(port);
    recordingViewDisconnected(owner).catch(console.error);
  });
});
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  const view = { owner: viewOwner(sender, message.viewId), viewId: message.viewId, tabId: sender.tab?.id, documentId: sender.documentId };
  const fromConnectionPage = sender.url?.split(/[?#]/)[0] === chrome.runtime.getURL('connect.html');
  if (message.type === 'margin-stop-account-tasks' && fromConnectionPage) {
    taskCommand({ action: 'stopProvider', provider: message.provider === 'deepseek' ? 'deepseek' : 'openai' }, { start: false }).then(() => respond({}), error => respond({ error: error.message }));
    return true;
  }
  if (message.type === 'margin-account-changed' && fromConnectionPage) {
    const directory = directories[message.provider === 'deepseek' ? 'deepseek' : 'openai'];
    directory.invalidateAccount().then(() => {
      // Start warming the directory before the connect tab returns to the reader.
      directory.account().catch(console.error);
      notify({ type: 'account-changed' });
      respond({});
    }, error => respond({ error: error.message }));
    return true;
  }
  if (message.type === 'pi-dictation') {
    const dispatch = async () => {
      const { sessionId, action } = message;
      const sourceId = isPanel(sender) && sessionId ? (await store.get(sessionId)).sourceId : viewSource(sender);
      return voice(action, sessionId, sourceId, sender, message.recordingId, notify, view);
    };
    dispatch().then(result => respond({ result }), error => respond({ error: error.message }));
    return true;
  }
  if (message.type === 'voice-event' && sender.url === offscreenUrl) {
    notify(message.event);
    respond({});
    return;
  }
  if (message.type === 'task-host-failed' && sender.url === offscreenUrl) {
    recoverTasks().finally(scheduleOffscreenRelease).then(() => respond({}), error => respond({ error: error.message }));
    return true;
  }
  if (message.type === 'task-event' && sender.url === offscreenUrl) {
    notify(message.event);
    if (message.event.type === 'sessions') scheduleOffscreenRelease();
    respond({});
    return;
  }
  if (message.type !== 'pi-sources') return;
  // Normalize the previous private message names at the transport boundary.
  const { sessionId: discussionId, sessionIds: discussionIds, ...fields } = message.values || {};
  const values = { discussionId, discussionIds, ...fields };
  const windowId = sender.tab?.windowId ?? (isPanel(sender) ? message.windowId : undefined);
  handle(message.action, values, sender, view, windowId).then(result => respond({ result }), error => respond({ error: error.message, code: error.code, context: error.context }));
  return true;
});

chrome.tabs.onRemoved.addListener(id => microphoneTabClosed(id, notify).catch(console.error));
