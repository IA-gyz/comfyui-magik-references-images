// Minimal DOM stand-in: enough for the panel construction path exercised by
// extension.test.mjs. Layout properties report zero so the auto-fit logic
// (which needs real geometry) stays out of the test's way.

class DomEl {
    constructor(tag) {
        this.tagName = String(tag).toUpperCase();
        this.children = [];
        this.parentNode = null;
        this.style = {};
        this.dataset = {};
        this.attributes = new Map();
        this.listeners = new Map();
        this.classes = new Set();
        this.value = '';
        this.textContent = '';
        this.isConnected = true;
        const self = this;
        this.classList = {
            add: (...names) => names.forEach(name => self.classes.add(name)),
            remove: (...names) => names.forEach(name => self.classes.delete(name)),
            contains: name => self.classes.has(name),
        };
    }

    get className() {
        return [...this.classes].join(' ');
    }

    set className(value) {
        this.classes = new Set(String(value).split(/\s+/).filter(Boolean));
    }

    append(...elements) {
        for (const element of elements) {
            element.parentNode = this;
            this.children.push(element);
        }
    }

    appendChild(element) {
        this.append(element);
        return element;
    }

    prepend(element) {
        element.parentNode = this;
        this.children.unshift(element);
    }

    replaceChildren(...elements) {
        this.children.length = 0;
        this.append(...elements);
    }

    insertBefore(element, reference) {
        element.parentNode = this;
        const index = this.children.indexOf(reference);
        if (index < 0) this.children.push(element);
        else this.children.splice(index, 0, element);
        return element;
    }

    remove() {
        if (this.parentNode) {
            this.parentNode.children = this.parentNode.children.filter(child => child !== this);
            this.parentNode = null;
        }
    }

    addEventListener(type, handler) {
        if (!this.listeners.has(type)) this.listeners.set(type, []);
        this.listeners.get(type).push(handler);
    }

    removeEventListener(type, handler) {
        const handlers = this.listeners.get(type);
        if (handlers) this.listeners.set(type, handlers.filter(item => item !== handler));
    }

    setAttribute(name, value) {
        this.attributes.set(name, String(value));
    }

    removeAttribute(name) {
        this.attributes.delete(name);
    }

    getAttribute(name) {
        return this.attributes.has(name) ? this.attributes.get(name) : null;
    }

    querySelectorAll() {
        return [];
    }

    focus() {}

    showModal() {}

    click() {
        if (typeof this.onclick === 'function') this.onclick({});
    }

    get offsetWidth() { return 0; }

    get offsetHeight() { return 0; }

    get scrollHeight() { return 0; }

    get files() { return []; }
}

// Walks the element tree; used to find widgets by their placeholder text.
export function findByPlaceholder(root, placeholder) {
    if (root.placeholder === placeholder) return root;
    for (const child of root.children) {
        const found = findByPlaceholder(child, placeholder);
        if (found) return found;
    }
    return null;
}

export function installDom() {
    globalThis.document = {
        body: new DomEl('body'),
        createElement: tag => new DomEl(tag),
    };
    // Run callbacks synchronously: restoreUi/onConfigure depend on this, and the
    // auto-fit callback bails out on the zero geometry above.
    globalThis.requestAnimationFrame = callback => { callback(); return 0; };
    globalThis.confirm = () => true;
}
