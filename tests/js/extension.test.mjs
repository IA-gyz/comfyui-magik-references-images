// Integration smoke test: builds the real panel against a stubbed ComfyUI
// app/api and a minimal DOM. Catches module wiring mistakes (missing exports,
// undefined identifiers on the creation path) without a browser.
import test from 'node:test';
import assert from 'node:assert/strict';

import { installDom, findByPlaceholder } from './dom-stub.mjs';
import { api } from './stubs/api.js';
import { app } from './stubs/app.js';

installDom();
await import('../../web/references.js');
const { STYLES } = await import('../../web/styles.js');

function makeWidget(name, value = '') {
    return { name, value, type: 'x', options: {}, computeSize: () => [0, 0], draw: () => {}, callback: null };
}

function makeNode(portCount = 4, extraImageInputs = 0) {
    const widgets = [];
    for (let i = 1; i <= portCount; i++) widgets.push(makeWidget(`reference_${i}`));
    widgets.push(makeWidget('extra_references', '[]'));
    for (let i = 1; i <= portCount; i++) widgets.push(makeWidget(`output_${i}`, String(i)));
    widgets.push(makeWidget('title'));
    widgets.push(makeWidget('description'));
    widgets.push(makeWidget('pinned_outputs', '[]'));
    const inputs = [];
    for (let i = 1; i <= portCount + extraImageInputs; i++) inputs.push({ name: `image_${i}`, link: null });
    const outputs = [];
    for (let i = 1; i <= portCount; i++) outputs.push({ name: `Image ${i}`, type: 'IMAGE' });
    outputs.push({ name: 'description', type: 'STRING' }, { name: 'Name', type: 'STRING' });
    return {
        id: 42,
        size: [580, 200],
        properties: {},
        widgets,
        inputs,
        outputs,
        flags: {},
        graph: { links: new Map(), getNodeById: () => null },
        domWidgets: [],
        addDOMWidget(name, type, element, options) {
            const widget = { name, type, element, options, computeSize: () => [0, 0] };
            this.domWidgets.push(widget);
            return widget;
        },
        setDirtyCanvas() {},
        computeSize: () => [580, 400],
        setSize(size) { this.size = size; },
        disconnectInput() {},
        removeInput(index) { this.inputs.splice(index, 1); },
        addOutput(name, type) { this.outputs.push({ name, type }); },
        onResize: null,
        onConfigure: null,
        onRemoved: null,
        onExecuted: null,
        onConnectionsChange: null,
    };
}

async function buildNode(typeName, portCount, extraImageInputs = 0) {
    const extension = app.extensions[0];
    class NodeType {}
    const outputTypes = Array(portCount).fill('IMAGE').concat(['STRING', 'STRING']);
    await extension.beforeRegisterNodeDef(NodeType, { name: typeName, output: outputTypes });
    assert.equal(typeof NodeType.prototype.onNodeCreated, 'function');
    const node = makeNode(portCount, extraImageInputs);
    NodeType.prototype.onNodeCreated.call(node);
    return { extension, node };
}

function panelRoot(node) {
    const host = node.domWidgets[0].element;
    return host.children[0];
}

test('the extension registers once under the Magik name', () => {
    assert.equal(app.extensions.length, 1);
    assert.equal(app.extensions[0].name, 'Magik.4ReferencesImages');
});

test('unrelated node types are ignored', async () => {
    class OtherType {}
    await app.extensions[0].beforeRegisterNodeDef(OtherType, { name: 'KSampler', output: ['LATENT'] });
    assert.equal(OtherType.prototype.onNodeCreated, undefined);
});

test('builds the Magik4 panel and hides the data widgets', async () => {
    api.reset();
    const { node } = await buildNode('Magik4ReferencesImages', 4);
    assert.equal(node.domWidgets.length, 1);
    assert.equal(node.domWidgets[0].name, 'references_panel');
    const root = panelRoot(node);
    assert.ok(root.classList.contains('magik-four-refs'));
    assert.equal(root.children[0].tagName, 'STYLE');
    assert.equal(root.children[0].textContent, STYLES);
    // Every data widget is hidden in every renderer flavour.
    for (const widget of node.widgets) {
        assert.equal(widget.type, 'converted-widget');
        assert.equal(widget.hidden, true);
        assert.equal(widget.options.hidden, true);
    }
    // The collection counter and the presets section made it into the panel.
    assert.ok(findByPlaceholder(root, 'Preset name…'));
    assert.ok(findByPlaceholder(root, 'Collection title…'));
    await new Promise(resolve => setTimeout(resolve, 0)); // let fetchPresets settle
    assert.ok(api.calls.some(call => call.url.startsWith('/magik/references-images/presets')));
});

test('port count follows the node definition and surplus inputs are removed', async () => {
    const { node } = await buildNode('Magik6ReferencesImages', 6, 2); // two surplus image sockets
    assert.equal(node.inputs.length, 6);
    assert.deepEqual(node.inputs.map(input => input.name),
        ['image_1', 'image_2', 'image_3', 'image_4', 'image_5', 'image_6']);
    assert.ok(node.widgets.some(widget => widget.name === 'reference_6'));
});

test('restores saved UI state through onConfigure', async () => {
    const { node } = await buildNode('Magik8ReferencesImages', 8);
    const root = panelRoot(node);
    node.onConfigure({
        properties: {
            magik_ui: {
                active: 2,
                presetName: 'Saved set',
                folderMode: 'replace',
                folderSource: 'server',
                folderPath: '/tmp/pictures',
                inputs: ['a.png', null, 'c.png'],
            },
        },
    });
    assert.equal(findByPlaceholder(root, 'Preset name…').value, 'Saved set');
    assert.equal(findByPlaceholder(root, '/path/to/image/folder').value, '/tmp/pictures');
    const mode = root.children.flatMap(function collect(el) { return [el, ...el.children.flatMap(collect)]; })
        .find(el => el.tagName === 'SELECT' && el.getAttribute('aria-label') === 'Folder load mode');
    assert.equal(mode.value, 'replace');
    // The preset did not exist server-side yet: it stays pending until the list arrives.
    assert.ok(node.properties.magik_ui);
});

test('the queue hook randomizes only matching, enabled submissions', async () => {
    const { node } = await buildNode('Magik4ReferencesImages', 4);
    node.widgets.find(widget => widget.name === 'reference_1').value = 'pool/a.png';
    node.properties.magik_randomize_on_queue = true;

    // Stale prompt: its serialized reference_1 no longer matches the live pool.
    const stale = {
        output: { '42': { class_type: 'Magik4ReferencesImages', inputs: { reference_1: 'pool/b.png', output_1: 9 } } },
        workflow: null,
    };
    await api.queuePrompt(0, stale);
    assert.notEqual(api.lastQueued.prompt, stale); // cloned, but left untouched
    assert.equal(stale.output['42'].inputs.output_1, 9);
    assert.equal(api.lastQueued.prompt.output['42'].inputs.output_1, 9);

    // Matching prompt: the pool holds one image, so randomization assigns it to
    // the first free output and empties the rest; the result is synced into the prompt.
    const fresh = {
        output: { '42': { class_type: 'Magik4ReferencesImages', inputs: { reference_1: 'pool/a.png', output_1: 1 } } },
        workflow: null,
    };
    await api.queuePrompt(0, fresh);
    // The hook mutates the clone it submits, not the caller's object.
    const submitted = api.lastQueued.prompt.output['42'].inputs;
    assert.equal(submitted.output_1, 1);
    assert.equal(submitted.output_2, 0);
    assert.equal(submitted.output_3, 0);
    assert.equal(submitted.output_4, 0);

    // Disabled again: pass-through without cloning.
    node.properties.magik_randomize_on_queue = false;
    const plain = { output: { '42': { class_type: 'Magik4ReferencesImages', inputs: {} } } };
    await api.queuePrompt(0, plain);
    assert.equal(api.lastQueued.prompt, plain);
});

test('node removal cleans up without errors', async () => {
    const { node } = await buildNode('Magik9ReferencesImages', 9);
    assert.doesNotThrow(() => node.onRemoved());
    // With the node gone, submissions pass through untouched.
    const prompt = { output: {} };
    await api.queuePrompt(0, prompt);
    assert.equal(api.lastQueued.prompt, prompt);
});
