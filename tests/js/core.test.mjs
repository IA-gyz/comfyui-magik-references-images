// Pure helpers in web/core.js (no ComfyUI imports; element() needs a DOM, so the
// stub is installed — no ComfyUI stub hooks required for this file).
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './dom-stub.mjs';
import { MAX_IMAGES, NODE_TYPES, element, randomSample, isImageName } from '../../web/core.js';

installDom();

test('constants', () => {
    assert.equal(MAX_IMAGES, 128);
    assert.deepEqual(NODE_TYPES, ['Magik4ReferencesImages', 'Magik6ReferencesImages',
        'Magik8ReferencesImages', 'Magik9ReferencesImages']);
});

test('element creates the element, types buttons and appends', () => {
    const parent = { appended: [], append(...items) { this.appended.push(...items); } };
    const button = element('button', parent, 'Go');
    assert.equal(button.type, 'button');
    assert.equal(button.textContent, 'Go');
    assert.deepEqual(parent.appended, [button]);
    const plain = element('div', parent);
    assert.equal(plain.type, undefined);
    assert.equal(plain.textContent, '');
    assert.equal(parent.appended.length, 2);
});

test('randomSample returns unique samples from the pool', () => {
    const pool = ['a', 'b', 'c', 'd', 'e'];
    for (let i = 0; i < 50; i++) {
        const sample = randomSample(pool, 3);
        assert.equal(sample.length, 3);
        assert.equal(new Set(sample).size, 3);
        for (const item of sample) assert.ok(pool.includes(item));
    }
    assert.equal(randomSample(pool).length, 4); // default count
});

test('randomSample handles small pools', () => {
    assert.deepEqual(randomSample([], 3), []);
    const single = randomSample(['only'], 4);
    assert.deepEqual(single, ['only']);
    assert.equal(new Set(randomSample(['a', 'b'], 2)).size, 2);
});

test('randomSample reaches every pool member over many draws', () => {
    const seen = new Set();
    for (let i = 0; i < 300; i++) seen.add(randomSample(['x', 'y'], 1)[0]);
    assert.deepEqual([...seen].sort(), ['x', 'y']);
});

test('randomSample does not mutate the input', () => {
    const pool = [3, 1, 2];
    randomSample(pool, 3);
    assert.deepEqual(pool, [3, 1, 2]);
});

test('isImageName matches readable image formats case-insensitively', () => {
    for (const name of ['a.png', 'a.PNG', 'b.jpg', 'c.jpeg', 'd.webp', 'e.gif', 'f.bmp',
        'g.tiff', 'h.tif', 'i.avif', 'j.ico', 'k.ppm', 'l.pgm', 'm.pbm', 'n.apng']) {
        assert.ok(isImageName(name), name);
    }
    for (const name of ['notes.txt', 'a.pdf', 'a.eps', 'archive.zip', 'a.svg', '']) {
        assert.ok(!isImageName(name), name);
    }
});
