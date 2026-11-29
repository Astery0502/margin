import { hasTaskWorker, runTaskCommand } from '../agents/host.js';
import { runVoiceCommand, voiceIdle } from '../dictation/offscreen.js';

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.url !== chrome.runtime.getURL('background.js')) return;
  let result;
  switch (message.type) {
    case 'task-command': result = runTaskCommand(message.command); break;
    case 'voice-command': result = runVoiceCommand(message.command); break;
    case 'has-task-worker': result = hasTaskWorker(); break;
    case 'offscreen-idle': result = voiceIdle() && runTaskCommand({ action: 'isIdle' }); break;
    default: return;
  }
  Promise.resolve(result).then(result => respond({ result }), error => respond({ error: error.message }));
  return true;
});
