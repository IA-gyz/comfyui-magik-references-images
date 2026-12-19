// Stub of ComfyUI's scripts/app.js: records registered extensions.
export const app = {
    extensions: [],
    registerExtension(extension) {
        this.extensions.push(extension);
        return extension;
    },
};
