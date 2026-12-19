// The "Randomize on queue" submission hook (web/queue.js).
// Runs in its own process (tests/js/run_all.mjs) so the module singleton is fresh.
import test from 'node:test';
import assert from 'node:assert/strict';
import { api } from './stubs/api.js';
import { queueRandomizers, installQueueHook } from '../../web/queue.js';

test('installQueueHook wraps queuePrompt exactly once', () => {
    const original = api.queuePrompt;
    installQueueHook();
    assert.notEqual(api.queuePrompt, original);
    const wrapped = api.queuePrompt;
    installQueueHook(); // second call must not double-wrap
    assert.equal(api.queuePrompt, wrapped);
});

test('prompts pass through untouched when no randomizer is enabled', async () => {
    const prompt = { output: { '1': { class_type: 'Magik4ReferencesImages', inputs: {} } } };
    await api.queuePrompt(0, prompt);
    assert.equal(api.lastQueued.prompt, prompt); // same object: not cloned
});

test('prompts without an output map are passed through', async () => {
    const entry = { enabled: () => true, apply: () => assert.fail('apply must not run') };
    queueRandomizers.add(entry);
    const prompt = { workflow: {} };
    await api.queuePrompt(0, prompt);
    assert.equal(api.lastQueued.prompt, prompt);
    queueRandomizers.delete(entry);
});

test('enabled randomizers clone the prompt and are applied to the copy', async () => {
    const applied = [];
    const entry = { enabled: () => true, apply: prompt => applied.push(prompt) };
    queueRandomizers.add(entry);
    const prompt = { output: { '1': { class_type: 'Magik4ReferencesImages', inputs: {} } } };
    await api.queuePrompt(0, prompt);
    assert.notEqual(api.lastQueued.prompt, prompt); // cloned so batch callers keep their object
    assert.equal(applied.length, 1);
    assert.equal(applied[0], api.lastQueued.prompt);
    queueRandomizers.delete(entry);
});

test('disabled randomizers are skipped', async () => {
    const entry = { enabled: () => false, apply: () => assert.fail('apply must not run') };
    queueRandomizers.add(entry);
    const prompt = { output: { '1': {} } };
    await api.queuePrompt(0, prompt);
    assert.equal(api.lastQueued.prompt, prompt);
    queueRandomizers.delete(entry);
});

test('extra queuePrompt arguments are forwarded', async () => {
    const prompt = { output: {} };
    await api.queuePrompt(2, prompt, 'front', 'back');
    assert.deepEqual(api.lastQueued, { number: 2, prompt, args: ['front', 'back'] });
});
