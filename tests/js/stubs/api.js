// Stub of ComfyUI's scripts/api.js: records fetches, serves canned responses,
// and records queue submissions.
export const api = {
    calls: [],
    responses: [],
    lastQueued: null,
    fetchApi(url, options) {
        this.calls.push({ url, options });
        const next = this.responses.shift();
        return Promise.resolve(next ?? { ok: true, status: 200, json: async () => ({ presets: [], favorites: [] }) });
    },
    apiURL(url) {
        return url;
    },
    queuePrompt(number, prompt, ...args) {
        this.lastQueued = { number, prompt, args };
        return Promise.resolve();
    },
    reset() {
        this.calls.length = 0;
        this.responses.length = 0;
        this.lastQueued = null;
    },
};
