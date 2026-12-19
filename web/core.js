// Magik References Images — pure helpers shared by the frontend modules.
// Kept free of ComfyUI imports so tests/js/*.test.mjs can run under plain node.

export const MAX_IMAGES = 128;
export const NODE_TYPES = ['Magik4ReferencesImages', 'Magik6ReferencesImages', 'Magik8ReferencesImages', 'Magik9ReferencesImages'];

export function element(tag, parent, text) {
    const el = document.createElement(tag);
    if (tag === 'button') el.type = 'button';
    if (text) el.textContent = text;
    parent.append(el);
    return el;
}

export function randomSample(items, count = 4) {
    const shuffled = [...items];
    for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    return shuffled.slice(0, count);
}

export function isImageName(name) {
    return /\.(png|jpe?g|webp|gif|bmp|tiff?|avif|ico|ppm|pgm|pbm|apng)$/i.test(name);
}
