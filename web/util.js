// Magik References Images — backend communication helpers.
import { api } from '../../../scripts/api.js';

export const API_BASE = '/magik/references-images';
export const PRESET_BASE = API_BASE + '/presets';
export const UPLOAD_SUBFOLDER = 'magik_references_images';

// ComfyUI's fetchApi accepts timeoutMs natively (verified in 0.49.1; older
// frontends ignore unknown options). Pin it explicitly so a stalled request
// cannot hold a panel's inert state on an undocumented core default.
export const REQUEST_TIMEOUT_MS = 120_000;

export async function request(url, options) {
    let response;
    try {
        response = await api.fetchApi(url, {timeoutMs: REQUEST_TIMEOUT_MS, ...options});
    } catch (error) {
        if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
            throw new Error(`Request timed out after ${REQUEST_TIMEOUT_MS / 1000} seconds. Check the ComfyUI console, then try again.`);
        }
        throw error;
    }
    let data = null;
    try { data = await response.json(); } catch { /* body is not JSON: stale backend, proxy error page, ... */ }
    if (!response.ok || data === null) {
        // A 404 without a JSON body means the route does not exist: the Python module was not (re)loaded.
        const stale = response.status === 404 && data === null;
        const error = new Error(stale ? 'This Magik endpoint was not found. Restart ComfyUI so the updated Python module loads, then hard-refresh the browser.'
            : data?.error || (response.ok ? 'Unexpected response from ComfyUI (not JSON).' : `Request failed (${response.status})`));
        error.status = response.status;
        throw error;
    }
    return data;
}

export function thumb(value) {
    return api.apiURL(`${API_BASE}/thumbnail?${new URLSearchParams({image: value})}`);
}

export function fullImage(value) {
    const normalized = value.replaceAll('\\', '/');
    const slash = normalized.lastIndexOf('/');
    return api.apiURL(`/view?${new URLSearchParams({filename: normalized.slice(slash + 1), subfolder: slash < 0 ? '' : normalized.slice(0, slash), type: 'input'})}`);
}

export function post(url, body) {
    return request(url, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
}
