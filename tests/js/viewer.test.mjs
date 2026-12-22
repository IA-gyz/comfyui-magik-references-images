// Regression coverage for the viewer split defect (audit P1-1): createViewer
// must receive the collection's field widgets, or every open() throws and the
// viewer ships dead. Also covers the dialog lifecycle (append/remove).
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './dom-stub.mjs';
import { createViewer } from '../../web/viewer.js';

installDom();

const fields = [
    {value: 'magik_references_images/uploads/a.png'},
    {value: 'magik_references_images/uploads/b.png'},
    {value: ''},
];

function findDialog() {
    return document.body.children.find(el => el.tagName === 'DIALOG') ?? null;
}

function findByText(root, text) {
    if (root.textContent?.includes(text)) return root;
    for (const child of root.children) {
        const found = findByText(child, text);
        if (found) return found;
    }
    return null;
}

test('viewer opens from the field list and shows the collection position', () => {
    const view = createViewer(fields);
    view.open('magik_references_images/uploads/b.png', 1);
    const dialog = findDialog();
    assert.ok(dialog, 'open() must append the dialog to the document');
    // Entries come from the fields: 2 non-empty images, opened at position 2.
    assert.ok(findByText(dialog, '2 / 2'), 'caption must count the collection');
    assert.ok(findByText(dialog, 'magik_references_images/uploads/b.png'), 'caption must name the image');
    view.close();
    assert.equal(findDialog(), null, 'close() must remove the dialog');
});

test('argument-free createViewer throws — the P1-1 regression control', () => {
    // Known-positive control: this is exactly the pre-fix shape. `fields` must
    // stay a required parameter so a future caller cannot silently re-break it.
    const view = createViewer();
    assert.throws(() => view.open('some/path.png', 0), TypeError);
});
