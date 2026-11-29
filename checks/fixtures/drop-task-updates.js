import { PiBrowser } from '../../extension/client.js';

const subscribe = PiBrowser.subscribe;
PiBrowser.subscribe = listener => subscribe(event => {
  if (document.documentElement?.hasAttribute('data-miss-task-updates') &&
      ['message', 'sessions', 'interaction'].includes(event.type)) {
    if (event.type === 'sessions') document.documentElement.setAttribute('data-miss-task-updates', 'dropped');
    return;
  }
  listener(event);
});
