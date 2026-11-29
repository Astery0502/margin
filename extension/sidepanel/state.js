// Session storage survives background suspension. Drafts are keyed separately so
// browsing a panel never has to read or copy its pending image attachments.
const storage = chrome.storage.session;
const locked = operation => navigator.locks.request('margin-panel-state', operation);
const prefix = windowId => `panel/${windowId}/`;

export function panelState(windowId) {
  if (!Number.isInteger(windowId) || windowId < 0) throw new Error('Open the side panel in the source window.');
  const root = prefix(windowId);
  const active = root + 'active';
  const related = root + 'related';
  const receiptKey = discussionId => root + 'handoff/' + discussionId;
  const inputKey = discussionId => root + 'input/' + discussionId;
  return {
    async snapshot() {
      const values = await storage.get([active, related]);
      return { activeId: values[active], relatedId: values[related] };
    },
    relate: discussionId => locked(() => storage.set({ [related]: discussionId })),
    activate: discussionId => locked(() => storage.set({ [active]: discussionId, [related]: null })),
    handoff(discussionId, input, fromOwner) {
      return locked(async () => {
        const key = receiptKey(discussionId);
        if ((await storage.get(key))[key]) throw new Error('Open the pending draft in the side panel before transferring another.');
        const id = crypto.randomUUID();
        await storage.set({ [active]: discussionId, [related]: null, [key]: { id, fromOwner }, [inputKey(discussionId)]: input });
        return id;
      });
    },
    async input(discussionId, handoffId) {
      const key = receiptKey(discussionId);
      const input = inputKey(discussionId);
      const values = await storage.get([key, input]);
      const receipt = values[key];
      if (receipt && (!handoffId || receipt.id === handoffId)) return { id: receipt.id, input: values[input] };
      return null;
    },
    accept(discussionId, handoffId, transfer) {
      return locked(async () => {
        const key = receiptKey(discussionId);
        const receipt = (await storage.get(key))[key];
        if (!receipt || receipt.id !== handoffId) return;
        await transfer(receipt.fromOwner);
        await storage.remove([key, inputKey(discussionId)]);
      });
    },
  };
}

export function forgetDiscussions(ids) {
  const removed = new Set(ids);
  return locked(async () => {
    const keys = (await storage.getKeys()).filter(key => key.startsWith('panel/'));
    const selection = await storage.get(keys.filter(key => key.endsWith('/active') || key.endsWith('/related')));
    await storage.remove(keys.filter(key => removed.has(selection[key]) || removed.has(key.split('/')[3])));
  });
}

chrome.windows.onRemoved.addListener(windowId => {
  locked(async () => storage.remove((await storage.getKeys()).filter(key => key.startsWith(prefix(windowId))))).catch(console.error);
});
