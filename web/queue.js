// Magik References Images — "Randomize on queue" submission hook.
import { api } from '../../../scripts/api.js';

export const queueRandomizers = new Set();
let queueHookInstalled = false;
export function installQueueHook() {
    if (queueHookInstalled || typeof api.queuePrompt !== 'function') return;
    const original = api.queuePrompt;
    api.queuePrompt = function (number, prompt, ...args) {
        // Work on a separate submission: batch queue callers may reuse prompt objects.
        if (prompt?.output && [...queueRandomizers].some(entry => entry.enabled())) {
            prompt = JSON.parse(JSON.stringify(prompt));
            for (const entry of queueRandomizers) if (entry.enabled()) entry.apply(prompt);
        }
        return original.call(this, number, prompt, ...args);
    };
    queueHookInstalled = true;
}
