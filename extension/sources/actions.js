export function listenForSourceActions({ openSelection, readBody, locate }) {
  chrome.runtime.onMessage.addListener((message, _sender, respond) => {
    if (message.type !== 'pi-source-content') return;
    async function run() {
      switch (message.action) {
        case 'selection': return { opened: Boolean(await openSelection()) };
        case 'body': return { text: await readBody() };
        case 'locate': await locate(message.source); return { located: true };
        default: throw new Error('Unknown source action.');
      }
    }
    run().then(respond, error => respond({ error: error.message }));
    return true;
  });
}
