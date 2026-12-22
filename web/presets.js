// Magik References Images — the Presets section: favourites, search, save/load/rename/delete,
// the preview gallery and ZIP export/import. Everything the section needs from the panel
// arrives through `ctx`, so the module has no hidden coupling to the rest of the extension.
import { api } from '../../../scripts/api.js';
import { element, randomSample, MAX_IMAGES } from './core.js';
import { PRESET_BASE, request, post, thumb } from './util.js';

const FAVORITE_MIME = 'application/x-magik-favorite';  // own type, so card/output drops never mistake a favourite for an image

export function createPresetsSection(ctx) {
    const { root, node, portCount, fields, outputs, titleField, titleInput, descriptionField,
            descriptionInput, setCount, refresh, persistUi, message, scheduleFit, readPins,
            inputCaptures, linked, isPinned, exclusions, undoStack, redoStack, resetCycle,
            isRemoved } = ctx;
                // Favorites: a curated, ordered strip of presets that load with one click (shared by every Magik node).
                const presetsSection = element('details', root); presetsSection.className = 'section presets'; presetsSection.open = true;
                element('summary', presetsSection, 'Presets');
                const favBox = element('div', root); favBox.className = 'favs-box';
                element('div', favBox, '★ Favorites').className = 'favs-title';
                const favList = element('div', favBox); favList.className = 'favs';
                const searchRow = element('div', root); searchRow.className = 'row';
                const search = element('input', searchRow); search.placeholder = 'Search presets…'; search.setAttribute('aria-label', 'Search presets');
                const reload = element('button', searchRow, 'Refresh');
                const presetRow = element('div', root); presetRow.className = 'row preset-row';
                const presetPrev = element('button', presetRow, '◀'); presetPrev.setAttribute('aria-label', 'Previous preset'); presetPrev.title = 'Load the previous preset'; presetPrev.style.padding = '6px 9px';
                const select = element('select', presetRow); select.setAttribute('aria-label', 'Saved presets');
                const presetNext = element('button', presetRow, '▶'); presetNext.setAttribute('aria-label', 'Next preset'); presetNext.title = 'Load the next preset'; presetNext.style.padding = '6px 9px';
                const star = element('button', presetRow, '☆'); star.style.padding = '6px 9px';
                const load = element('button', presetRow, 'Load');
                const rename = element('button', presetRow, 'Rename');
                const remove = element('button', presetRow, 'Delete');
                const presetToggle = element('button', root, 'Show preset previews');
                presetToggle.style.marginTop = '8px'; presetToggle.setAttribute('aria-expanded', 'false');
                let presetsVisible = false;
                const gallery = element('div', root); gallery.className = 'gallery'; gallery.style.display = 'none';
                presetToggle.onclick = () => {
                    presetsVisible = !presetsVisible;
                    gallery.style.display = presetsVisible ? 'grid' : 'none';
                    presetToggle.textContent = presetsVisible ? 'Hide preset previews' : 'Show preset previews';
                    presetToggle.setAttribute('aria-expanded', String(presetsVisible));
                    if (presetsVisible) presetSamples.clear();
                    drawGallery(); scheduleFit();
                };
                const transferRow = element('div', root); transferRow.className = 'row';
                const exportOne = element('button', transferRow, 'Export selected');
                const exportAll = element('button', transferRow, 'Export all');
                const importButton = element('button', transferRow, 'Import ZIP…');
                const importPicker = element('input', transferRow); importPicker.type = 'file'; importPicker.accept = '.zip,application/zip'; importPicker.style.display = 'none';
                const saveRow = element('div', root); saveRow.className = 'row';
                const name = element('input', saveRow); name.placeholder = 'Preset name…';
                const save = element('button', saveRow, 'Save');
                let presets = [], favorites = [], lastLoaded = null, sequence = 0, timer;
                const presetSamples = new Map();
    let pendingPreset = null;
                name.addEventListener('input', persistUi);
                select.addEventListener('change', persistUi);
                presetToggle.addEventListener('click', persistUi);
                presetsSection.addEventListener('toggle', () => { persistUi(); scheduleFit(); });
                const drawGallery = () => {
                    gallery.replaceChildren();
                    if (!presetsVisible) { scheduleFit(); return; }
                    for (const preset of presets) {
                        const images = preset.images || [];
                        const card = element('button', gallery); card.className = `preset${select.value === preset.name ? ' active' : ''}`;
                        element('div', card, `${preset.favorite > 0 ? '★ ' : ''}${preset.name} · ${images.length} images`);
                        const strip = element('div', card); strip.className = 'mini'; strip.style.gridTemplateColumns = `repeat(${portCount === 9 ? 3 : portCount === 8 ? 4 : portCount === 6 ? 3 : 2},minmax(0,1fr))`;
                        const key = JSON.stringify([preset.name, images]);
                        if (!presetSamples.has(key)) presetSamples.set(key, randomSample([...new Set(images.filter(Boolean))], portCount));
                        const sampled = presetSamples.get(key);
                        Array.from({length: portCount}, (_, i) => sampled[i] || '').forEach((path, i) => { const cell = element('div', strip); cell.className = 'preset-cell'; const img = element('img', cell); img.alt = path ? `Random image ${i + 1}` : 'Empty'; img.loading = 'lazy'; if (path) img.src = thumb(path); });
                        card.onclick = () => { select.value = preset.name; name.value = preset.name; drawGallery(); };
                        card.ondblclick = () => { select.value = preset.name; load.onclick(); };
                    }
                    scheduleFit();
                };
                const fetchPresets = async () => {
                    const seq = ++sequence, selected = select.value;
                    try {
                        const data = await request(`${PRESET_BASE}?${new URLSearchParams({q: search.value})}`);
                        if (seq !== sequence || isRemoved()) return;
                        presets = data.presets || []; favorites = data.favorites || []; presetSamples.clear(); select.replaceChildren();
                        if (!presets.length) { const option = element('option', select, 'No matching presets'); option.value = ''; }
                        for (const preset of presets) { const option = element('option', select, preset.name); option.value = preset.name; }
                        const wanted = pendingPreset ?? selected; pendingPreset = null;
                        if (presets.some(p => p.name === wanted)) select.value = wanted;
                        load.disabled = rename.disabled = remove.disabled = !presets.length;
                        presetPrev.disabled = presetNext.disabled = presets.length < 2; star.disabled = !presets.length;
                        persistUi(); syncStar(); drawFavorites(); drawGallery();
                    } catch (error) { message(error.message, true); }
                };
                const download = async all => {
                    exportOne.disabled = exportAll.disabled = true;
                    try {
                        if (!all && !select.value) throw new Error('Select a preset first.');
                        const query = all ? '' : `?${new URLSearchParams({name: select.value})}`;
                        const response = await api.fetchApi(`${PRESET_BASE}/export${query}`);
                        if (!response.ok) { const data = await response.json().catch(() => null); throw new Error(data?.error || (response.status === 404 ? 'Export endpoint not found. Restart ComfyUI so the updated Python module loads.' : `Export failed (${response.status}).`)); }
                        const url = URL.createObjectURL(await response.blob());
                        const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'Magik_References_Presets.zip';
                        document.body.append(anchor); anchor.click(); anchor.remove();
                        setTimeout(() => URL.revokeObjectURL(url), 1000);
                        message('Preset ZIP exported, including the referenced image files.');
                    } catch (error) { message(error.message, true); }
                    finally { exportOne.disabled = exportAll.disabled = false; }
                };
                exportOne.onclick = () => download(false); exportAll.onclick = () => download(true);
                importButton.onclick = () => importPicker.click();
                importPicker.onchange = async () => {
                    if (!importPicker.files[0]) return;
                    importButton.disabled = true;
                    try {
                        const body = new FormData(); body.append('archive', importPicker.files[0]);
                        const result = await request(`${PRESET_BASE}/import`, {method: 'POST', body});
                        search.value = '';
                        const names = result.names || [];
                        if (names.length) { pendingPreset = names[0]; name.value = names[0]; }
                        await fetchPresets();
                        message(`Imported ${result.count ?? names.length} preset(s). Existing names are kept; duplicates receive a numbered suffix.`);
                    } catch (error) { message(error.message, true); }
                    finally { importButton.disabled = false; importPicker.value = ''; }
                };
                select.onchange = () => { name.value = select.value; drawGallery(); };
                const stepPreset = delta => {
                    if (presets.length < 2) return;
                    const current = presets.findIndex(p => p.name === select.value);
                    const target = current < 0 ? (delta > 0 ? 0 : presets.length - 1) : (current + delta + presets.length) % presets.length;
                    select.value = presets[target].name; select.onchange(); persistUi(); load.onclick();
                };
                presetPrev.onclick = () => stepPreset(-1);
                presetNext.onclick = () => stepPreset(1);
                search.oninput = () => { clearTimeout(timer); sequence++; timer = setTimeout(fetchPresets, 200); };
                const selectedPreset = () => presets.find(p => p.name === select.value);
                const syncStar = () => {
                    const isFavorite = (selectedPreset()?.favorite || 0) > 0;
                    star.textContent = isFavorite ? '★' : '☆'; star.style.color = isFavorite ? '#e5bd58' : '';
                    star.title = isFavorite ? 'Remove the selected preset from Favorites' : 'Add the selected preset to Favorites';
                    star.setAttribute('aria-label', star.title); star.setAttribute('aria-pressed', String(isFavorite));
                };
                const setFavorite = async (presetName, value) => {
                    try {
                        await post(`${PRESET_BASE}/manage`, {action: 'favorite', name: presetName, value});
                        await fetchPresets(); message(value ? `\u201c${presetName}\u201d added to Favorites.` : `\u201c${presetName}\u201d removed from Favorites.`);
                    } catch (error) { message(error.message, true); }
                };
                const reorderFavorites = async (from, to) => {
                    const names = favorites.map(p => p.name), a = names.indexOf(from), b = names.indexOf(to);
                    if (a < 0 || b < 0 || a === b) return;
                    names.splice(b, 0, names.splice(a, 1)[0]);
                    try { await post(`${PRESET_BASE}/manage`, {action: 'reorder_favorites', names}); await fetchPresets(); }
                    catch (error) { message(error.message, true); }
                };
                const useFavorite = async name => {
                    if ([...select.options].some(option => option.value === name)) select.value = name;
                    await loadPresetByName(name);
                    persistUi(); syncStar(); drawGallery();
                };
                function drawFavorites() {
                    favList.replaceChildren();
                    if (!favorites.length) {
                        element('span', favList, 'Select a preset and press \u2606 to keep it here for one-click loading.').className = 'favs-hint';
                        scheduleFit(); return;
                    }
                    const active = lastLoaded ?? select.value;
                    for (const preset of favorites) {
                        const images = preset.images || [];
                        const chip = element('div', favList); chip.className = `fav${preset.name === active ? ' active' : ''}`;
                        chip.draggable = true; chip.tabIndex = 0; chip.setAttribute('role', 'button');
                        chip.title = `${preset.name} \u00b7 ${images.length} images \u2014 click to load, drag to reorder`;
                        const first = images.find(Boolean);
                        if (first) { const img = element('img', chip); img.loading = 'lazy'; img.alt = ''; img.src = thumb(first); }
                        else element('span', chip, '\u2205').className = 'fav-empty';
                        element('span', chip, preset.name).className = 'fav-name';
                        const unstar = element('button', chip, '★'); unstar.className = 'fav-unstar';
                        unstar.title = 'Remove from Favorites'; unstar.setAttribute('aria-label', `Remove ${preset.name} from Favorites`);
                        unstar.onclick = event => { event.stopPropagation(); setFavorite(preset.name, false); };
                        chip.onclick = () => useFavorite(preset.name);
                        chip.onkeydown = event => { if (event.target === chip && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); useFavorite(preset.name); } };
                        chip.ondragstart = event => { event.dataTransfer.setData(FAVORITE_MIME, preset.name); event.dataTransfer.effectAllowed = 'move'; };
                        chip.ondragover = event => { if (event.dataTransfer?.types?.includes(FAVORITE_MIME)) { event.preventDefault(); chip.classList.add('drop'); } };
                        chip.ondragleave = () => chip.classList.remove('drop');
                        chip.ondrop = event => {
                            chip.classList.remove('drop'); const from = event.dataTransfer?.getData(FAVORITE_MIME); if (!from) return;
                            event.preventDefault(); event.stopPropagation(); reorderFavorites(from, preset.name);
                        };
                    }
                    scheduleFit();
                }
                star.onclick = () => { const preset = selectedPreset(); if (preset) setFavorite(preset.name, !(preset.favorite > 0)); };
                select.addEventListener('change', () => { lastLoaded = null; syncStar(); drawFavorites(); });
                reload.onclick = fetchPresets;
                const applyPreset = preset => {
                    const images = preset.images || [];
                    undoStack.length = redoStack.length = 0; resetCycle();
                    node.properties.magik_excluded_images = (preset.excluded || []).map(index => images[index]).filter(Boolean);
                    setCount(images.length);
                    fields.forEach((field, i) => { field.value = images[i] || ''; });
                    outputs.forEach((field, i) => { field.value = preset.outputs?.[i] ?? (i < images.length ? i + 1 : 0); });
                    titleField.value = preset.title || ''; titleInput.value = titleField.value;
                    descriptionField.value = preset.description || ''; descriptionInput.value = descriptionField.value;
                    name.value = preset.name; lastLoaded = preset.name; refresh(); drawFavorites(); message(`Preset loaded: ${preset.name}`);
                };
                // Apply revalidates against the server: a preset renamed or deleted
                // in another tab must not apply from the stale cached list (audit P4-3).
                const loadPresetByName = async name => {
                    if (!name) return;
                    load.disabled = true;
                    try {
                        const data = await request(`${PRESET_BASE}?${new URLSearchParams({q: search.value})}`);
                        const fresh = (data.presets || []).find(preset => preset.name === name);
                        if (!fresh) {
                            await fetchPresets();
                            message(`Preset "${name}" no longer exists (renamed or deleted).`, true);
                            return;
                        }
                        applyPreset(fresh);
                    } catch (error) { message(error.message, true); }
                    finally { load.disabled = !presets.length; }
                };
                load.onclick = () => loadPresetByName(select.value);
                rename.onclick = async () => {
                    try {
                        const old = select.value, next = name.value.trim();
                        if (old === next) { message('Enter the new name in the preset name field, then click Rename.'); return; }
                        await post(`${PRESET_BASE}/manage`, {action: 'rename', name: old, new_name: next});
                        pendingPreset = next;
                        await fetchPresets(); message(`Preset renamed to ${next}.`);
                    } catch (error) { message(error.message, true); }
                };
                remove.onclick = async () => {
                    if (!confirm(`Delete preset “${select.value}”? Image files will be kept.`)) return;
                    try { await post(`${PRESET_BASE}/manage`, {action: 'delete', name: select.value}); await fetchPresets(); message('Preset deleted.'); }
                    catch (error) { message(error.message, true); }
                };
                save.onclick = async () => {
                    save.disabled = true;
                    try {
                        const images = fields.map(field => field.value || '');
                        const selected = outputs.map(field => Number(field.value));
                        for (let i = 0; i < portCount; i++) if (linked(i) || isPinned(i)) {
                            const captured = linked(i) ? inputCaptures[i] : readPins()[i];
                            if (!linked(i) && captured === '') { selected[i] = 0; continue; }
                            if (!captured) throw new Error(`Run the workflow first to capture Input ${i + 1}.`);
                            let index = images.indexOf(captured);
                            if (index < 0) {
                                if (images.length >= MAX_IMAGES) throw new Error('Free a collection slot before saving connected input snapshots.');
                                index = images.push(captured) - 1;
                            }
                            selected[i] = index + 1;
                        }
                        const payload = {name: name.value.trim(), images, excluded: images.map((path, i) => exclusions().has(path) ? i : -1).filter(i => i >= 0), outputs: selected, title: titleField.value || '', description: descriptionField.value || ''};
                        try { await post(PRESET_BASE, payload); }
                        catch (error) {
                            if (error.status !== 409) throw error;
                            if (!confirm(`Replace preset “${payload.name}”?`)) return;
                            payload.overwrite = true; await post(PRESET_BASE, payload);
                        }
                        pendingPreset = payload.name; search.value = ''; await fetchPresets(); message(`Preset saved: ${payload.name}`);
                    } catch (error) { message(error.message, true); }
                    finally { save.disabled = false; }
                };
    const persistState = () => ({ preset: pendingPreset ?? select.value, presetName: name.value,
                                 presetsVisible, presetsOpen: presetsSection.open });
    const restorePresetUi = saved => {
        if (!saved || typeof saved !== 'object') return;
        if (typeof saved.presetName === 'string') name.value = saved.presetName;
        if (typeof saved.preset === 'string' && saved.preset) {
            if ([...select.options].some(option => option.value === saved.preset)) select.value = saved.preset;
            else pendingPreset = saved.preset;
        }
        if (saved.presetsVisible === true && !presetsVisible) presetToggle.onclick();
        if (saved.presetsOpen === false) presetsSection.open = false;
        if (Array.isArray(saved.inputs)) saved.inputs.slice(0, portCount).forEach((path, i) => { inputCaptures[i] = typeof path === 'string' && path && linked(i) ? path : null; });
        drawGallery();
    };
    presetsSection.append(favBox, searchRow, presetRow, saveRow, presetToggle, gallery, transferRow);
    return { section: presetsSection, fetchPresets, persistState, restorePresetUi, dispose: () => clearTimeout(timer) };
}
