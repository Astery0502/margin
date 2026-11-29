import { PiBrowser } from './client.js';
import { discussionActions } from './discussions/actions.js';
import { loadConversation } from './discussions/view.js';
import { tabSource } from './sources/urls.js';
import { bindIconHints } from './sidepanel/icon-hints.js';
import { discussionDirectory } from './sidepanel/directory.js';

const { id: windowId } = await chrome.windows.getCurrent();
PiBrowser.bindPanelWindow(windowId);
const $ = id => document.getElementById(id);
const context = { activeId: null, activeSourceId: null, relatedId: null, pageId: null, pageTitle: '' };
const hideIconHint = bindIconHints($('icon-hint'));
const directory = discussionDirectory(context, { openDiscussion, setView, feedback });
const threadActions = $('thread-actions');
threadActions.innerHTML = discussionActions.buttons({ compactHints: true });
let conversation;
let navigation = 0;
let relatedRevision = 0;
let initialized = false;

function feedback(message, error = false) {
  $('feedback').textContent = message;
  $('feedback').classList.toggle('error', error);
}

function setView(view) {
  if (view === 'thread' && document.body.dataset.view !== 'thread') directory.leave();
  hideIconHint();
  document.body.dataset.view = view;
}

function sourceCard(open) {
  $('source-card').hidden = !open;
  $('source-toggle').setAttribute('aria-expanded', String(open));
}

function renderThread(session) {
  if (context.activeId !== session.id) return;
  const source = session.source;
  context.activeSourceId = session.sourceId;
  if ($('panel-title').textContent !== session.title) $('panel-title').textContent = session.title;
  $('source-toggle').disabled = false;
  threadActions.disabled = false;
  if ($('source-card').dataset.sessionId !== session.id) {
    $('source-card').dataset.sessionId = session.id;
    $('source-link').href = source.citationUrl || source.url;
    $('source-link').textContent = source.title || source.url;
    $('source-quote').textContent = source.selection;
  }
  $('other-page').hidden = source.id === context.pageId;
}

function showRelated(id) {
  relatedRevision++;
  context.relatedId = id;
  $('list-toggle').classList.toggle('related', Boolean(id));
}

function backToList() {
  navigation++;
  conversation?.hide();
  setView('list');
  sourceCard(false);
  directory.enter();
  const entry = document.querySelector('.discussion.active .discussion-open');
  (entry?.checkVisibility() ? entry : $('scope').querySelector(':checked')).focus({ preventScroll: true });
}

// A panel closed before accepting the draft leaves it available on reopen.
async function receiveHandoff(id, handoffId) {
  await navigator.locks.request(`margin-handoff/${windowId}/${id}`, async () => {
    const handoff = await PiBrowser.request('panelInput', { discussionId: id, handoffId });
    if (!handoff) return;
    conversation.acceptInput(id, handoff.input);
    await PiBrowser.request('acceptPanelInput', { discussionId: id, handoffId: handoff.id });
  });
}

async function showDiscussion(id, { activate = false, relatedId = null, handoffId } = {}) {
  const epoch = ++navigation;
  conversation?.hide();
  context.activeId = id;
  showRelated(relatedId);
  sourceCard(false);
  $('panel-title').textContent = '';
  $('source-toggle').disabled = true;
  threadActions.disabled = true;
  setView('thread');
  if (activate) $('list-toggle').focus();
  try {
    if (activate) await PiBrowser.request('activate', { discussionId: id });
    if (epoch !== navigation) return;
    if (!conversation) {
      const { PiConversation } = await loadConversation();
      if (epoch !== navigation) return;
      conversation = new PiConversation($('conversation'), { client: PiBrowser, actions: threadActions, onRender: renderThread });
    }
    await receiveHandoff(id, handoffId);
    if (epoch !== navigation) return;
    await conversation.show(id);
    if (epoch === navigation) feedback('');
  } catch (error) {
    if (epoch !== navigation) return;
    backToList();
    feedback(error.message, true);
  }
}

function openDiscussion(id) {
  return showDiscussion(id, { activate: true });
}

function forgetDiscussion() {
  navigation++;
  context.activeId = context.activeSourceId = null;
  conversation?.hide();
  if (document.body.dataset.view === 'thread') backToList();
}

async function load() {
  const epoch = navigation;
  const revision = relatedRevision;
  try {
    const snapshot = await PiBrowser.request('snapshot');
    if (epoch !== navigation) return;
    const relatedId = revision === relatedRevision ? snapshot.relatedId : context.relatedId;
    const showActive = snapshot.activeId && (!initialized || document.body.dataset.view === 'thread');
    initialized = true;
    if (showActive) await showDiscussion(snapshot.activeId, { relatedId });
    else {
      showRelated(relatedId);
      context.activeId = snapshot.activeId;
      if (!context.activeId) forgetDiscussion();
      await directory.refresh();
    }
  } catch (error) { feedback(error.message, true); }
}

async function currentPage() {
  const [tab] = await chrome.tabs.query({ active: true, windowId });
  const id = tabSource(tab);
  const changed = context.pageId !== id;
  const title = tab?.title || (id && new URL(id).hostname) || '';
  const renamed = context.pageTitle !== title;
  context.pageId = id;
  context.pageTitle = title;
  $('other-page').hidden = !context.activeId || id === context.activeSourceId;
  if (initialized && changed) directory.pageChanged();
  else if (initialized && renamed) directory.render();
}

const unsubscribe = PiBrowser.subscribe(event => {
  if (event.type === 'removed' || event.type === 'sessions') {
    const removed = event.type === 'removed' ? event.discussionIds : event.change?.deleted ? event.change.discussionIds || [event.change.discussionId] : [];
    if (removed.includes(context.relatedId)) showRelated(null);
    if (removed.includes(context.activeId)) forgetDiscussion();
    directory.changed(event.sourceId || event.change?.sourceId, removed);
  } else if (event.type === 'panel-session') {
    initialized = true;
    showDiscussion(event.discussionId, { handoffId: event.handoffId }).catch(error => feedback(error.message, true));
  } else if (event.type === 'related') {
    showRelated(event.discussionId);
    directory.render();
  } else if (event.type === 'connection') load();
});

$('conversation').addEventListener('pi-conversation-forked', event => openDiscussion(event.detail.id));
$('list-toggle').addEventListener('click', backToList);
$('source-toggle').addEventListener('click', () => sourceCard($('source-card').hidden));
$('settings').addEventListener('click', () => PiBrowser.request('settings').catch(error => feedback(error.message, true)));
const tabActivated = info => { if (info.windowId === windowId) currentPage(); };
const tabUpdated = (_id, change, tab) => { if (tab.windowId === windowId && tab.active && (change.url || change.title || change.status === 'complete')) currentPage(); };
chrome.tabs.onActivated.addListener(tabActivated);
chrome.tabs.onUpdated.addListener(tabUpdated);
window.addEventListener('pagehide', () => {
  unsubscribe();
  conversation?.dispose();
  chrome.tabs.onActivated.removeListener(tabActivated);
  chrome.tabs.onUpdated.removeListener(tabUpdated);
});
currentPage().catch(error => feedback(error.message, true));
load();
