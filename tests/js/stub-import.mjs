// Entry point for running one frontend test file in isolation:
//   node --import ./stub-import.mjs core.test.mjs
// It installs the loader that redirects ComfyUI frontend imports to local stubs.
import { register } from 'node:module';

register(new URL('./stub-hooks.mjs', import.meta.url));
