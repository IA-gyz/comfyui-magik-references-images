// Redirect the ComfyUI frontend imports used by web/*.js to local stubs so
// the modules can be loaded under plain node.
export async function resolve(specifier, context, nextResolve) {
    if (/scripts\/(app|api)\.js$/.test(specifier)) {
        const name = specifier.endsWith('app.js') ? 'app.js' : 'api.js';
        return { url: new URL(`./stubs/${name}`, import.meta.url).href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
}
