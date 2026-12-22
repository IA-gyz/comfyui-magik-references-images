import { app } from '../../../scripts/app.js';
import { MAX_IMAGES, NODE_TYPES, element, randomSample, isImageName } from './core.js';
import { request, post, thumb, fullImage, API_BASE, UPLOAD_SUBFOLDER } from './util.js';
import { queueRandomizers, installQueueHook } from './queue.js';
import { STYLES } from './styles.js';
import { createViewer } from './viewer.js';
import { createPresetsSection } from './presets.js';

app.registerExtension({
    name: 'Magik.4ReferencesImages',
    async beforeRegisterNodeDef(type, data) {
        if (!NODE_TYPES.includes(data.name)) return;
        const imageCount = Array.isArray(data.output) ? data.output.filter(value => value === 'IMAGE').length : 0;
        const portCount = imageCount === 9 || data.name === 'Magik9ReferencesImages' ? 9 : imageCount === 8 || data.name === 'Magik8ReferencesImages' ? 8 : imageCount === 6 || data.name === 'Magik6ReferencesImages' ? 6 : 4;
        const portNumbers = Array.from({length: portCount}, (_, i) => i + 1);
        const defaultWidth = portCount >= 6 ? 780 : 580;
        const created = type.prototype.onNodeCreated;
        type.prototype.onNodeCreated = function () {
            const result = created?.apply(this, arguments);
            const node = this;
            const fields = portNumbers.map(i => node.widgets.find(w => w.name === `reference_${i}`));
            const extra = node.widgets.find(w => w.name === 'extra_references');
            const titleField = node.widgets.find(w => w.name === 'title');
            const pinField = node.widgets.find(w => w.name === 'pinned_outputs');
            // Parsed widget strings are memoised on the raw value: refresh() asks for them hundreds of times.
            let pinsRaw = null, pinsParsed = [];
            const pinList = () => {
                const raw = pinField.value || '[]';
                if (raw !== pinsRaw) {
                    pinsRaw = raw;
                    try { const values = JSON.parse(raw); pinsParsed = Array.from({length: portCount}, (_, i) => typeof values?.[i] === 'string' ? values[i] : null); } catch { pinsParsed = Array(portCount).fill(null); }
                }
                return pinsParsed;
            };
            const readPins = () => pinList().slice();  // callers get a copy they may edit
            const isPinned = i => pinList()[i] !== null;
            const descriptionField = node.widgets.find(w => w.name === 'description');
            const outputs = portNumbers.map(i => node.widgets.find(w => w.name === `output_${i}`));
            let extraRaw = null, extraParsed = [];
            const extraList = () => {
                const raw = extra.value || '[]';
                if (raw !== extraRaw) {
                    extraRaw = raw;
                    try { const value = JSON.parse(raw); extraParsed = Array.isArray(value) ? value.slice(0, MAX_IMAGES - portCount).map(path => typeof path === 'string' ? path : '') : []; } catch { extraParsed = []; }
                }
                return extraParsed;
            };
            const readExtra = () => extraList().slice();
            const dragToken = `magik-${Date.now()}-${Math.random()}`;
            const dragType = 'application/x-magik-reference';
            let activeOutput = 0;
            // Keep exactly four direct input-to-output sockets, independent of collection size.
            for (let index = (node.inputs?.length || 0) - 1; index >= 0; index--) {
                const match = /^image_(\d+)$/.exec(node.inputs[index].name);
                if (match && Number(match[1]) > portCount) node.removeInput(index);
            }
            // These widgets only carry data (edited through the panel below), so hide them in every renderer:
            // the legacy canvas trick (type/computeSize/draw), plus the `hidden` flags that newer frontends and
            // Nodes 2.0 honour. Each flag is guarded because some frontends expose `hidden` as getter-only.
            const hideDataWidget = field => {
                field.type = 'converted-widget'; field.computeSize = () => [0, -4]; field.draw = () => {};
                try { field.options = {...field.options, hidden: true}; }
                catch { try { field.options.hidden = true; } catch { /* options not writable */ } }
                try { field.hidden = true; } catch { /* getter-only: options.hidden covers it */ }
            };
            [...fields, extra, ...outputs, titleField, descriptionField, pinField].forEach(hideDataWidget);
            const root = document.createElement('div'); root.className = 'magik-four-refs';
            let scheduleFit = () => {};
            element('style', root).textContent = STYLES;
            const titleRow = element('div', root); titleRow.className = 'title-row';
            titleRow.style.cssText = 'width:100%';
            const titleInput = element('input', titleRow); titleInput.type = 'text'; titleInput.placeholder = 'Collection title…';
            titleInput.maxLength = 512; titleInput.value = titleField.value || '';
            titleInput.setAttribute('aria-label', 'Reference collection title');
            titleInput.className = 'title-input';
            titleInput.oninput = () => { titleField.value = titleInput.value; node.setDirtyCanvas(true, true); scheduleFit(); };
            const view = createViewer(fields);
            const mosaic = element('div', root); mosaic.className = 'output-mosaic'; mosaic.style.gridTemplateColumns = `repeat(${portCount === 9 ? 3 : portCount === 8 ? 4 : portCount},minmax(0,1fr))`;
            const outputTiles = outputs.map((_, i) => {
                const tile = element('div', mosaic); tile.className = 'output-tile';
                const cell = element('div', tile); cell.className = 'preview';
                const img = element('img', cell); img.alt = `Output ${i + 1}`; img.style.cursor = 'zoom-in';
                const empty = element('span', cell, 'Empty'); empty.className = 'output-empty';
                const pin = element('button', cell, '📌'); pin.className = 'pin-output';
                pin.style.cssText = 'position:absolute;top:5px;right:5px;z-index:2;font-size:18px;padding:3px 5px';
                pin.onclick = event => {
                    event?.stopPropagation();
                    const values = readPins();
                    values[i] = values[i] === null ? (linked(i) ? inputCaptures[i] || '' : fields[Number(outputs[i].value) - 1]?.value || '') : null;
                    pinField.value = JSON.stringify(values); refresh();
                };
                pin.ondblclick = event => event.stopPropagation();
                pin.addEventListener('keydown', event => event.stopPropagation());
                const badge = element('span', tile, `Output ${i + 1}`); badge.className = 'output-badge';
                const dims = element('span', tile); dims.className = 'output-badge output-dims'; dims.style.cssText = 'color:#aebbd0;min-height:1.4em';
                img.onload = () => { if (cell.dataset.path) { empty.style.display = 'none'; dims.textContent = `${img.naturalWidth} × ${img.naturalHeight} px`; } };
                img.onerror = () => { dims.textContent = ''; if (cell.dataset.path) { empty.textContent = 'Preview unavailable'; empty.style.display = 'flex'; } };
                cell.tabIndex = 0; cell.setAttribute('role', 'button');
                cell.setAttribute('aria-label', `Activate output ${i + 1}`);
                cell.onclick = () => { activeOutput = i; refresh(); };
                cell.onkeydown = event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); cell.onclick(); } };
                cell.ondblclick = () => { if (cell.dataset.path) view.open(cell.dataset.path, linked(i) ? i : Number(outputs[i].value) - 1, linked(i) ? `Input ${i + 1}` : isPinned(i) ? 'Pinned image' : ''); };
                img.style.cursor = 'grab'; img.draggable = true; cell.draggable = true;
                cell.title = 'Drop a loaded card to assign; drag onto another output to swap selections';
                cell.ondragstart = event => {
                    if (event.target?.closest?.('button') || isPinned(i) || linked(i)) { event.preventDefault(); return; }
                    event.stopPropagation(); event.dataTransfer.effectAllowed = 'move';
                    event.dataTransfer.setData(dragType, JSON.stringify({token: dragToken, kind: 'output', index: i}));
                };
                cell.ondragend = () => outputTiles.forEach(item => item.cell.style.outline = '');
                cell.ondragover = event => {
                    event.preventDefault(); event.stopPropagation();
                    cell.style.outline = isPinned(i) || linked(i) ? '2px solid #dd7777' : '2px solid #69cfff';
                    event.dataTransfer.dropEffect = isPinned(i) || linked(i) ? 'none' : 'move';
                };
                cell.ondragleave = () => { cell.style.outline = ''; };
                cell.ondrop = event => {
                    event.preventDefault(); event.stopPropagation(); cell.style.outline = '';
                    let source;
                    try { source = JSON.parse(event.dataTransfer.getData(dragType)); } catch { return; }
                    if (source.token !== dragToken || !Number.isInteger(source.index)) return;
                    if (isPinned(i) || linked(i)) { message('Unpin or disconnect this output before changing its selection.', true); return; }
                    const next = outputs.map(field => Number(field.value));
                    if (source.kind === 'output') {
                        const from = source.index;
                        if (from < 0 || from >= portCount || from === i) return;
                        if (isPinned(from) || linked(from)) { message('Pinned or connected outputs cannot be swapped.', true); return; }
                        [next[i], next[from]] = [next[from], next[i]];
                    } else {
                        if (source.index < 0 || source.index >= fields.length || !fields[source.index].value) return;
                        next[i] = source.index + 1;
                    }
                    changeSelections(next, {newActive: i});
                    message(source.kind === 'output' ? 'Output selections swapped.' : `Image ${source.index + 1} assigned to Output ${i + 1}.`);
                };
                return {tile, cell, img, empty, badge, pin, dims};
            });
            const selectionRow = element('div', root); selectionRow.className = 'row toolbar';
            const selectionHint = element('span', selectionRow); selectionHint.className = 'toolbar-hint';
            const redoButton = element('button', selectionRow, 'Redo');
            const undoButton = element('button', selectionRow, 'Undo'); undoButton.title = 'Undo the last selection or collection edit';
            undoButton.onclick = undoSelection;
            redoButton.onclick = () => restoreHistory(redoStack, undoStack, 'Change reapplied.');
            element('button', selectionRow, 'Clear active slot').onclick = () => { const selected = outputs.map(field => Number(field.value)); selected[activeOutput] = 0; changeSelections(selected, {disconnectSlot: activeOutput}); };
            element('button', selectionRow, 'Reset outputs').onclick = () => changeSelections(portNumbers, {newActive: 0});
            const exclusions = () => new Set(Array.isArray(node.properties?.magik_excluded_images) ? node.properties.magik_excluded_images : []);
            let cycleKey = '', cycleUsed = new Set();
            const resetCycle = () => { cycleKey = ''; cycleUsed = new Set(); };
            const randomizeSelections = (quiet = false) => {
                const locked = readPins();
                const free = outputs.map((_, i) => i).filter(i => !isPinned(i) && !linked(i));
                if (!free.length) { if (!quiet) message('All outputs are pinned or connected. Unpin or disconnect a slot to randomize it.'); return false; }
                const seen = new Set(locked.filter(Boolean));
                const pool = fields.map((field, i) => ({path: field.value, index: i + 1})).filter(item => {
                    if (!item.path || seen.has(item.path) || exclusions().has(item.path)) return false;
                    seen.add(item.path); return true;
                });
                if (!pool.length) { if (!quiet) message('No eligible images. Load images or include some cards in randomization.', true); return false; }
                let chosen, nextUsed, nextKey;
                if (node.properties?.magik_avoid_repeats === true) {
                    nextKey = JSON.stringify(pool.map(item => item.path).sort());
                    nextUsed = new Set(nextKey === cycleKey ? cycleUsed : []);
                    chosen = [];
                    while (chosen.length < Math.min(free.length, pool.length)) {
                        let available = pool.filter(item => !nextUsed.has(item.path) && !chosen.some(value => value.path === item.path));
                        if (!available.length) {
                            nextUsed.clear();
                            available = pool.filter(item => !chosen.some(value => value.path === item.path));
                        }
                        const item = randomSample(available, 1)[0];
                        if (!item) break;
                        chosen.push(item); nextUsed.add(item.path);
                    }
                } else chosen = randomSample(pool, free.length);
                const next = outputs.map(field => Number(field.value)); free.forEach((index, i) => { next[index] = chosen[i]?.index || 0; });
                changeSelections(next, {forceRecord: !!nextUsed});
                if (nextUsed) { cycleUsed = nextUsed; cycleKey = nextKey; }
                message(`Selected ${chosen.length} random image(s) without repetition.${outputs.some((_, i) => linked(i)) ? ' Connected inputs still override their matching outputs.' : ''}`);
                return true;
            };
            element('button', selectionRow, 'Randomize').onclick = () => randomizeSelections();
            node.properties ??= {};
            const queueRow = element('label', root); queueRow.className = 'row';
            const queueToggle = element('input', queueRow); queueToggle.type = 'checkbox';
            queueToggle.checked = node.properties.magik_randomize_on_queue === true;
            queueToggle.setAttribute('aria-label', 'Randomize on queue');
            element('span', queueRow, 'Randomize on queue');
            queueToggle.onchange = () => {
                node.properties.magik_randomize_on_queue = queueToggle.checked;
                node.setDirtyCanvas(true, true);
            };
            const repeatRow = element('label', root); repeatRow.className = 'row';
            const repeatToggle = element('input', repeatRow); repeatToggle.type = 'checkbox';
            repeatToggle.checked = node.properties.magik_avoid_repeats === true;
            repeatToggle.setAttribute('aria-label', 'Avoid repeats');
            element('span', repeatRow, 'Avoid repeats');
            repeatToggle.title = 'Use every eligible image before starting a new shuffled cycle';
            repeatToggle.onchange = () => {
                node.properties.magik_avoid_repeats = repeatToggle.checked;
                resetCycle(); node.setDirtyCanvas(true, true);
            };
            const queueEntry = {
                enabled: () => !removed && node.properties?.magik_randomize_on_queue === true,
                apply: prompt => {
                    const submitted = prompt.output[String(node.id)];
                    if (!submitted?.inputs || !NODE_TYPES.includes(submitted.class_type)) return;
                    // A queue caller can reuse a prompt serialized before later UI edits.
                    // Keep that job intact rather than applying new indices to an old pool.
                    const stale = portNumbers.some((n, i) =>
                        (`reference_${n}` in submitted.inputs && submitted.inputs[`reference_${n}`] !== fields[i].value) ||
                        // A wired input whose upstream node is muted or bypassed is simply left out of the prompt: not stale.
                        // A link present in the prompt but missing from the node means the node changed since serialization.
                        (Array.isArray(submitted.inputs[`image_${n}`]) && !linked(i))) ||
                        ('extra_references' in submitted.inputs && submitted.inputs.extra_references !== extra.value) ||
                        ('pinned_outputs' in submitted.inputs && submitted.inputs.pinned_outputs !== pinField.value);
                    if (stale) { message('Queued snapshot differs from the current collection. Its original selections were kept; queue again to randomize.', true); return; }
                    randomizeSelections(true);
                    outputs.forEach((field, i) => { submitted.inputs[`output_${i + 1}`] = Number(field.value); });
                    const saved = prompt.workflow?.nodes?.find(item => String(item.id) === String(node.id));
                    if (saved) {
                        const serializedWidgets = node.widgets.filter(widget => widget.options?.serialize !== false);
                        if (Array.isArray(saved.widgets_values)) outputs.forEach(field => {
                            const index = serializedWidgets.indexOf(field);
                            if (index >= 0 && index < saved.widgets_values.length) saved.widgets_values[index] = Number(field.value);
                        });
                    }
                },
            };
            queueRandomizers.add(queueEntry); installQueueHook();
            const collectionRow = element('div', root); collectionRow.className = 'row';
            const counter = element('span', collectionRow);
            const folderRow = element('div', root); folderRow.className = 'row';
            const folderMode = element('select', folderRow); folderMode.setAttribute('aria-label', 'Folder load mode');
            const appendOption = element('option', folderMode, 'Append to collection'); appendOption.value = 'append';
            const replaceOption = element('option', folderMode, 'Replace collection'); replaceOption.value = 'replace';
            folderMode.value = 'append';
            const folderSource = element('select', folderRow); folderSource.setAttribute('aria-label', 'Folder location');
            const computer = element('option', folderSource, 'This computer'); computer.value = 'computer';
            const server = element('option', folderSource, 'ComfyUI server'); server.value = 'server';
            folderSource.value = 'computer';
            const loadFolder = element('button', folderRow, 'Load Folder');
            loadFolder.title = 'Choose a folder on this computer. Image files, including subfolders, are uploaded in filename order.';
            const pathRow = element('div', root); pathRow.className = 'row'; pathRow.style.display = 'none';
            const folderPath = element('input', pathRow); folderPath.placeholder = '/path/to/image/folder';
            folderPath.setAttribute('aria-label', 'Folder path on the ComfyUI server');
            folderSource.onchange = () => { pathRow.style.display = folderSource.value === 'server' ? 'flex' : 'none'; scheduleFit(); };
            // Keep the native picker outside the canvas widget, whose event handling
            // and visibility can interfere with directory selection in some browsers.
            const folderPicker = element('input', document.body); folderPicker.type = 'file';
            folderPicker.multiple = true; folderPicker.webkitdirectory = true;
            folderPicker.setAttribute('webkitdirectory', ''); folderPicker.setAttribute('directory', '');
            folderPicker.style.cssText = 'position:fixed;left:-10000px;top:0;width:1px;height:1px;opacity:0;pointer-events:none';
            folderPicker.addEventListener('click', event => event.stopPropagation());
            folderPicker.addEventListener('change', event => event.stopPropagation());
            loadFolder.onclick = event => {
                event?.preventDefault(); event?.stopPropagation();
                if (folderSource.value === 'server') return loadServerFolder();
                folderPicker.value = '';
                try { if (typeof folderPicker.showPicker === 'function') folderPicker.showPicker(); else folderPicker.click(); }
                catch { folderPicker.click(); }
            };
            node.properties ??= {};
            const cardsToggle = element('button', root, 'Hide cards');
            cardsToggle.className = 'ghost';
            const grid = element('div', root); grid.className = 'grid image-cards';
            function updateCardsVisibility() {
                const collapsed = node.properties?.magik_cards_collapsed === true;
                grid.style.display = collapsed ? 'none' : 'grid';
                cardsToggle.textContent = `${collapsed ? 'Show' : 'Hide'} cards (${fields.length})`;
                cardsToggle.setAttribute('aria-expanded', String(!collapsed));
                scheduleFit();
            }
            cardsToggle.onclick = () => { node.properties.magik_cards_collapsed = !node.properties.magik_cards_collapsed; updateCardsVisibility(); node.setDirtyCanvas(true, true); };
            const descriptionRow = element('div', root); descriptionRow.className = 'description-row';
            descriptionRow.style.cssText = 'width:100%';
            element('div', descriptionRow, 'description');
            const descriptionInput = element('textarea', descriptionRow);
            descriptionInput.setAttribute('aria-label', 'description'); descriptionInput.placeholder = 'description';
            descriptionInput.rows = 3; descriptionInput.value = descriptionField.value || '';
            descriptionInput.style.cssText = 'display:block;width:100%;min-height:72px;resize:vertical;font:13px/1.4 sans-serif;margin-top:5px';
            descriptionInput.oninput = () => { descriptionField.value = descriptionInput.value; node.setDirtyCanvas(true, true); scheduleFit(); };
            const addCard = element('button', grid, '+ Add image card'); addCard.className = 'add-card';
            addCard.title = 'Add an image card'; addCard.setAttribute('aria-label', 'Add an image card');
            const previews = [], inputCaptures = Array(portCount).fill(null);
            const status = document.createElement('div'); status.className = 'status'; status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
            const message = (text, error = false) => { status.textContent = text; status.style.color = error ? '#ff9b9b' : '#acd6af'; scheduleFit(); };
            const slotIndex = i => node.inputs?.findIndex(input => input.name === `image_${i + 1}`) ?? -1;
            const linked = i => { const index = slotIndex(i); return index >= 0 && node.inputs[index].link != null; };
            const refresh = () => {
                undoButton.disabled = undoStack.length === 0;
                redoButton.disabled = redoStack.length === 0;
                updateCardsVisibility();
                counter.textContent = `${fields.length} / ${MAX_IMAGES} images`;
                addCard.disabled = fields.length >= MAX_IMAGES;
                if (fields.length >= MAX_IMAGES) addCard.remove(); else grid.append(addCard);
                selectionHint.textContent = isPinned(activeOutput) ? `Output ${activeOutput + 1} is pinned. Unpin it to change its selection.` : linked(activeOutput) ? `Output ${activeOutput + 1} uses Input ${activeOutput + 1} directly. Disconnect it to select a loaded image.` : `Output ${activeOutput + 1} active — click a loaded image to assign it.`;
                const pinsNow = pinList(), linkedNow = outputs.map((_, k) => linked(k)), excludedNow = exclusions();
                fields.forEach((field, i) => {
                    const {img, label, hint, dice} = previews[i];
                    const excluded = excludedNow.has(field.value);
                    dice.textContent = excluded ? '🎲✕' : '🎲'; dice.style.opacity = excluded ? '0.4' : '1';
                    dice.disabled = !field.value; dice.setAttribute('aria-pressed', String(excluded));
                    dice.setAttribute('aria-label', `${excluded ? 'Include' : 'Exclude'} Image ${i + 1} ${excluded ? 'in' : 'from'} randomization`);
                    dice.title = excluded ? 'Excluded from randomization — click to include' : 'Included in randomization — click to exclude';
                    const value = field.value;
                    label.textContent = value || 'Empty slot'; label.title = value || '';
                    const assigned = outputs.map((w, k) => !linkedNow[k] && (pinsNow[k] !== null ? pinsNow[k] === value && !!value : Number(w.value) === i + 1) ? k + 1 : null).filter(Boolean);
                    hint.textContent = `${assigned.length ? 'Output ' + assigned.join(', ') : 'Not selected'}`;
                    previews[i].card.style.borderColor = !linkedNow[activeOutput] && (pinsNow[activeOutput] !== null ? pinsNow[activeOutput] === value && !!value : Number(outputs[activeOutput].value) === i + 1) ? '#69cfff' : assigned.length ? '#d9ba60' : '#555d6b';
                    if (value) {
                        const url = thumb(value);
                        if (img.dataset.reference !== url) { img.dataset.reference = url; img.src = url; }
                    } else { delete img.dataset.reference; img.removeAttribute('src'); }
                });
                outputTiles.forEach(({cell, img, empty, badge, pin, dims}, i) => {
                    cell.className = `preview${i === activeOutput ? ' output-active' : ''}`;
                    cell.setAttribute('aria-pressed', i === activeOutput ? 'true' : 'false');
                    const index = Number(outputs[i].value) - 1;
                    const locked = isPinned(i);
                    pin.setAttribute('aria-pressed', String(locked)); pin.setAttribute('aria-label', `${locked ? 'Unpin' : 'Pin'} output ${i + 1}`);
                    pin.title = locked ? 'Unpin this output' : 'Pin this output'; pin.style.opacity = locked ? '1' : '0.45'; pin.style.background = locked ? '#8b691d' : '#343944';
                    const direct = linked(i);
                    const value = direct ? inputCaptures[i] : locked ? readPins()[i] : index >= 0 && index < fields.length ? fields[index].value : '';
                    badge.textContent = `Output ${i + 1} — ${direct ? 'Input ' + (i + 1) : locked ? (value ? 'Pinned image' : 'Empty (pinned)') : index >= 0 ? 'Image ' + (index + 1) : 'Empty'}`;
                    cell.dataset.path = value || '';
                    if (value) {
                        const url = fullImage(value);
                        if (img.dataset.reference !== url) { img.dataset.reference = url; dims.textContent = ''; empty.textContent = 'Loading…'; empty.style.display = 'flex'; img.src = url; }
                        img.style.visibility = 'visible';
                    } else {
                        delete img.dataset.reference; img.removeAttribute('src'); img.style.visibility = 'hidden'; dims.textContent = '';
                        empty.textContent = direct ? 'Run workflow to preview' : 'Empty'; empty.style.display = 'flex';
                    }
                });
                node.setDirtyCanvas(true, true);
                persistUi();
                scheduleFit();
            };
            const disconnect = i => { const index = slotIndex(i); if (index >= 0 && linked(i)) node.disconnectInput(index); };
            // graph.links is a Map in newer frontends and a plain object in older ones.
            const linkById = id => {
                const links = node.graph?.links;
                if (id == null || !links) return undefined;
                return typeof links.get === 'function' ? links.get(id) : links[id];
            };
            const undoStack = [], redoStack = [];
            const snapshot = (connectionSlot = null) => ({
                pool: fields.map(field => field.value), indices: outputs.map(field => Number(field.value)),
                active: activeOutput, excluded: [...exclusions()], connectionSlot, cycleKey, cycleUsed: [...cycleUsed],
                connection: connectionSlot === null ? null : (() => {
                    const link = linkById(node.inputs[slotIndex(connectionSlot)]?.link);
                    return link ? {origin: link.origin_id, slot: link.origin_slot, capture: inputCaptures[connectionSlot]} : null;
                })(),
            });
            function remember(connectionSlot = null) {
                undoStack.push(snapshot(connectionSlot));
                if (undoStack.length > 50) undoStack.shift();
                redoStack.length = 0;
            }
            function changeSelections(next, {newActive = activeOutput, disconnectSlot = null, forceRecord = false} = {}) {
                const current = outputs.map(field => Number(field.value));
                next = next.map((value, i) => isPinned(i) ? current[i] : value);
                if (disconnectSlot !== null && isPinned(disconnectSlot)) disconnectSlot = null;
                const disconnecting = disconnectSlot !== null && linked(disconnectSlot);
                if (forceRecord || disconnecting || current.some((value, i) => value !== next[i])) remember(disconnecting ? disconnectSlot : null);
                if (disconnecting) disconnect(disconnectSlot);
                outputs.forEach((field, i) => { field.value = next[i]; });
                activeOutput = newActive; refresh();
            }
            function restoreHistory(from, to, text) {
                const previous = from.pop(); if (!previous) return;
                to.push(snapshot(previous.connectionSlot));
                const retained = outputs.map(field => fields[Number(field.value) - 1]?.value || '');
                node.properties.magik_excluded_images = previous.excluded;
                setCount(previous.pool.length);
                previous.pool.forEach((path, i) => { fields[i].value = path; });
                outputs.forEach((field, i) => {
                    field.value = isPinned(i) ? Math.max(0, fields.findIndex(item => item.value === retained[i]) + 1) : previous.indices[i];
                });
                activeOutput = previous.active;
                cycleKey = previous.cycleKey; cycleUsed = new Set(previous.cycleUsed);
                const slot = previous.connectionSlot;
                if (slot !== null && !isPinned(slot)) {
                    const current = linkById(node.inputs[slotIndex(slot)]?.link);
                    const target = previous.connection;
                    if (current && (!target || current.origin_id !== target.origin || current.origin_slot !== target.slot)) disconnect(slot);
                    if (target && !linked(slot)) {
                        node.graph?.getNodeById(target.origin)?.connect(target.slot, node, slotIndex(slot));
                        inputCaptures[slot] = target.capture;
                    }
                }
                refresh(); message(text);
            }
            function undoSelection() { restoreHistory(undoStack, redoStack, 'Previous collection and selections restored.'); }
            function swap(a, b) {
                if (a === b || a < 0 || b < 0 || a >= fields.length || b >= fields.length) return;
                if (fields[a].value === fields[b].value) return;
                remember();
                const previous = fields[a].value;
                fields[a].value = fields[b].value; fields[b].value = previous;
                refresh(); message('Loaded images swapped. Direct input connections are unchanged.');
            }
            function createCard(field, i) {
                const card = element('div', grid); card.className = 'card';
                card.draggable = true;
                card.ondragstart = event => {
                    if (event.target?.closest?.('button,input,select')) { event.preventDefault(); return; }
                    event.stopPropagation();
                    event.dataTransfer.effectAllowed = 'move';
                    event.dataTransfer.setData(dragType, JSON.stringify({token: dragToken, index: i}));
                };
                card.ondragend = () => previews.forEach(item => item.card.classList.remove('over'));
                const header = element('div', card); header.className = 'card-header';
                element('strong', header, `Image ${i + 1}`);
                const preview = element('div', card); preview.className = 'preview';
                const img = element('img', preview); img.draggable = true; img.alt = `Reference ${i + 1}`;
                img.loading = 'lazy'; img.decoding = 'async';
                img.style.cursor = 'pointer'; img.tabIndex = 0; img.title = 'Click to assign to the active output; double-click for a larger preview';
                const show = () => view.open(field.value, i);
                const assign = () => {
                    if (isPinned(activeOutput)) { message('Unpin the active output before assigning another image.', true); return; }
                    if (linked(activeOutput)) { message(`Output ${activeOutput + 1} is controlled by Input ${activeOutput + 1}. Disconnect that input first.`, true); return; }
                    if (!field.value) { message(`Image ${i + 1} is empty. Choose or connect an image first.`, true); return; }
                    const selected = outputs.map(field => Number(field.value)); selected[activeOutput] = i + 1;
                    changeSelections(selected); message(`Image ${i + 1} assigned to Output ${activeOutput + 1}.`);
                };
                img.onclick = event => { event?.stopPropagation(); assign(); };
                img.ondblclick = event => { event?.stopPropagation(); show(); };
                img.onkeydown = event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); assign(); } };
                card.onclick = event => { if (!event?.target?.closest?.('button,input,select')) assign(); };
                const hint = element('div', card); hint.style.cssText = 'font-size:11px;color:#aebbd0;margin:0;line-height:1.3';
                const label = element('div', card); label.className = 'filename';
                const dice = element('button', header, '🎲');
                dice.setAttribute('aria-label', `Exclude Image ${i + 1} from randomization`);
                dice.onclick = event => {
                    event?.stopPropagation(); if (!field.value) return;
                    remember(); const values = exclusions();
                    if (values.has(field.value)) values.delete(field.value); else values.add(field.value);
                    node.properties.magik_excluded_images = [...values]; refresh();
                };
                previews.push({img, label, hint, card, dice});
                img.onerror = () => message(`Image ${i + 1} is missing or cannot be previewed.`, true);
                const controls = element('div', card); controls.className = 'row';
                const button = element('button', controls, 'Choose image…');
                const picker = element('input', card); picker.type = 'file'; picker.accept = 'image/*'; picker.style.display = 'none';
                button.onclick = () => picker.click();
                let uploadSequence = 0;
                const upload = async file => {
                    if (!file) return;
                    const sequence = ++uploadSequence, originalPath = field.value;
                    button.disabled = true;
                    try {
                        const body = new FormData(); body.append('image', file);
                        body.append('type', 'input'); body.append('subfolder', UPLOAD_SUBFOLDER);
                        const uploaded = await request(`${API_BASE}/upload`, {method: 'POST', body});
                        if (removed || fields[i] !== field || sequence !== uploadSequence) return;
                        if (field.value !== originalPath) { message('Upload finished, but the card changed in the meantime. Its current image was kept.', true); return; }
                        remember();
                        field.value = [uploaded.subfolder, uploaded.name].filter(Boolean).join('/');
                        refresh(); message(`Image ${i + 1} loaded.`);
                    } catch (error) { message(error.message, true); }
                    finally { if (sequence === uploadSequence) { button.disabled = false; picker.value = ''; } }
                };
                picker.onchange = () => upload(picker.files[0]);
                card.ondragover = event => { event.preventDefault(); event.stopPropagation(); card.classList.add('over'); };
                card.ondragleave = () => card.classList.remove('over');
                card.ondrop = event => {
                    event.preventDefault(); event.stopPropagation(); card.classList.remove('over');
                    const encoded = event.dataTransfer.getData?.(dragType);
                    if (encoded) {
                        try {
                            const source = JSON.parse(encoded);
                            if (source.token === dragToken && source.kind !== 'output' && Number.isInteger(source.index)) swap(source.index, i);
                        } catch { message('Could not read the dragged image slot.', true); }
                        return;
                    }
                    upload(event.dataTransfer.files?.[0]);
                };
                element('button', header, 'Clear').onclick = () => { if (!field.value) return; remember(); field.value = ''; refresh(); message(`Image ${i + 1} cleared.`); };
                if (i >= portCount) {
                    const trash = element('button', header, '🗑');
                    trash.title = `Delete Image ${i + 1} card`; trash.setAttribute('aria-label', `Delete image ${i + 1} card`);
                    trash.onclick = event => { event?.stopPropagation(); deleteCard(i); };
                }
                const callback = field.callback;
                field.callback = function () { const value = callback?.apply(this, arguments); refresh(); return value; };
            }
            fields.forEach(createCard);
            function setCount(count) {
                count = Math.max(portCount, Math.min(MAX_IMAGES, count));
                while (fields.length < count) {
                    const i = fields.length;
                    const field = {};
                    Object.defineProperty(field, 'value', {
                        get() { return extraList()[i - portCount] || ''; },
                        set(value) {
                            const values = readExtra(); while (values.length <= i - portCount) values.push('');
                            values[i - portCount] = typeof value === 'string' ? value : '';
                            const raw = JSON.stringify(values); extra.value = raw; extraRaw = raw; extraParsed = values;
                        },
                    });
                    fields.push(field); field.value = field.value;
                    createCard(field, i);
                }
                while (fields.length > count) {
                    previews.pop().card.remove(); fields.pop();
                }
                extra.value = JSON.stringify(readExtra().slice(0, count - portCount));
                outputs.forEach(field => { if (Number(field.value) > count) field.value = 0; });
                refresh();
            }
            function deleteCard(index) {
                if (index < portCount || index >= fields.length) return;
                if (fields[index].value && !confirm(`Delete Image ${index + 1} card? The source file is kept.`)) return;
                remember();
                const paths = fields.map(field => field.value); paths.splice(index, 1);
                const mapped = outputs.map(field => { const value = Number(field.value); return value === index + 1 ? 0 : value > index + 1 ? value - 1 : value; });
                setCount(paths.length);
                paths.forEach((path, i) => { fields[i].value = path; });
                outputs.forEach((field, i) => { field.value = mapped[i]; });
                refresh(); message('Card deleted. Direct input connections are unchanged.');
            }
            addCard.onclick = () => { if (fields.length >= MAX_IMAGES) return; remember(); setCount(fields.length + 1); };
            function applyFolder(paths, replacing, start) {
                remember();
                if (replacing) {
                    fields.forEach(field => { field.value = ''; });
                    setCount(Math.max(portCount, paths.length));
                } else setCount(Math.max(fields.length, start + paths.length));
                paths.forEach((path, index) => { fields[start + index].value = path; });
                if (replacing) outputs.forEach((field, i) => { field.value = i < paths.length ? i + 1 : 0; });
                refresh();
            }
            async function loadServerFolder() {
                const replacing = folderMode.value === 'replace';
                let start = 0;
                if (!replacing) fields.forEach((field, i) => { if (field.value) start = i + 1; });
                if (start >= MAX_IMAGES) { message('Collection full. Choose Replace or clear final slots.', true); return; }
                root.inert = true; loadFolder.textContent = 'Loading…';
                try {
                    const data = await post(`${API_BASE}/folder`, {path: folderPath.value, limit: MAX_IMAGES - start});
                    if (removed) return;
                    const images = data.images || [];
                    const errors = (data.errors || []).slice(0, 3);
                    if (!images.length) { message(`No readable images found. Collection unchanged. ${errors.join('\n')}`, true); return; }
                    applyFolder(images, replacing, start);
                    message(`Loaded ${images.length} image(s). ${data.skipped} skipped at limit. ${data.failed} failed. ${errors.join('\n')}`, data.failed > 0);
                } catch (error) { message(error.message, true); }
                finally { root.inert = false; loadFolder.textContent = 'Load Folder'; }
            }
            folderPicker.onchange = async () => {
                const selected = Array.from(folderPicker.files || []);
                folderPicker.value = '';
                if (!selected.length) return;
                const files = selected.filter(file => file.type?.startsWith('image/') || isImageName(file.name));
                files.sort((a, b) => (a.webkitRelativePath || a.name).localeCompare(b.webkitRelativePath || b.name, undefined, {numeric: true, sensitivity: 'base'}));
                if (!files.length) { message('No supported image files found in this folder. Collection unchanged.', true); return; }
                const replacing = folderMode.value === 'replace';
                let start = 0;
                if (!replacing) fields.forEach((field, i) => { if (field.value) start = i + 1; });
                const capacity = MAX_IMAGES - start;
                if (capacity <= 0) { message(`The collection already contains ${MAX_IMAGES} images. Choose Replace or clear the final slots first.`, true); return; }
                root.inert = true;
                loadFolder.textContent = 'Loading…';
                const uploadedPaths = [];
                let attempted = 0, failed = 0;
                const errors = [];
                try {
                    for (const file of files) {
                        if (uploadedPaths.length >= capacity || removed) break;
                        attempted++;
                        message(`Uploading folder: ${attempted} / ${files.length} · ${uploadedPaths.length} loaded · ${failed} failed`);
                        try {
                            const body = new FormData(); body.append('image', file);
                            body.append('type', 'input'); body.append('subfolder', UPLOAD_SUBFOLDER);
                            const uploaded = await request(`${API_BASE}/upload`, {method: 'POST', body});
                            if (!uploaded.name) throw new Error('Upload returned no image filename.');
                            uploadedPaths.push([uploaded.subfolder, uploaded.name].filter(Boolean).join('/'));
                        } catch (error) { failed++; errors.push(`${file.name}: ${error.message}`); }
                    }
                    if (removed) return;
                    if (!uploadedPaths.length) {
                        message(`No images could be uploaded. Collection unchanged.\n${errors.slice(0, 3).join('\n')}`, true);
                        return;
                    }
                    // Stage uploads first: a cancelled picker or wholly failed load never clears existing selections.
                    applyFolder(uploadedPaths, replacing, start);
                    const skipped = files.length - attempted;
                    message(`${replacing ? 'Replaced collection with' : 'Appended'} ${uploadedPaths.length} image(s). ${skipped ? `${skipped} skipped at the ${MAX_IMAGES}-image limit. ` : ''}${failed ? `${failed} upload(s) failed. ` : ''}${selected.length - files.length} non-image file(s) ignored.${errors.length ? '\n' + errors.slice(0, 3).join('\n') : ''}`, failed > 0);
                } catch (error) { message(error.message, true); }
                finally { root.inert = false; loadFolder.textContent = 'Load Folder'; }
            };
            // UI state that is not a widget value: stored in node.properties so it survives a reload.
            // Undo/redo history and avoid-repeat cycle progress are deliberately session-only.
            let uiLocked = false;
            let removed = false;  // set by onRemoved; guards every async callback against a dead node
            const persistUi = () => {
                if (uiLocked || removed) return;
                node.properties ??= {};
                node.properties.magik_ui = {
                    active: activeOutput, ...presets.persistState(),
                    folderMode: folderMode.value, folderSource: folderSource.value, folderPath: folderPath.value,
                    inputs: inputCaptures.slice(0, portCount),
                };
            };
            const restoreUi = saved => {
                if (!saved || typeof saved !== 'object') return;
                if (Number.isInteger(saved.active) && saved.active >= 0 && saved.active < portCount) activeOutput = saved.active;
                if (saved.folderMode === 'append' || saved.folderMode === 'replace') folderMode.value = saved.folderMode;
                if (saved.folderSource === 'computer' || saved.folderSource === 'server') { folderSource.value = saved.folderSource; folderSource.onchange(); }
                if (typeof saved.folderPath === 'string') folderPath.value = saved.folderPath;
                presets.restorePresetUi(saved);
            };
            folderMode.addEventListener('change', persistUi);
            folderSource.addEventListener('change', persistUi);
            folderPath.addEventListener('input', persistUi);
            // Favorites: a curated, ordered strip of presets that load with one click (shared by every Magik node).
            const presets = createPresetsSection({
                root, node, portCount, fields, outputs, titleField, titleInput, descriptionField, descriptionInput,
                setCount, refresh, persistUi, message, scheduleFit: () => scheduleFit(), readPins, inputCaptures, linked, isPinned,  // late-bound: the real scheduleFit is assigned below
                exclusions, undoStack, redoStack, resetCycle, isRemoved: () => removed,
            });

            const executed = node.onExecuted;
            node.onExecuted = function (data) {
                const value = executed?.apply(this, arguments);
                if (Array.isArray(data?.magik_inputs)) {
                    data.magik_inputs.slice(0, portCount).forEach((path, i) => { inputCaptures[i] = path || null; });
                    refresh(); message('Previews updated. Save captures the connected images from this execution.');
                }
                return value;
            };
            const changed = node.onConnectionsChange;
            node.onConnectionsChange = function (kind, slot) {
                const value = changed?.apply(this, arguments);
                if (kind === 1) { const i = fields.findIndex((_, index) => slotIndex(index) === slot); if (i >= 0 && i < portCount) inputCaptures[i] = null; refresh(); }
                return value;
            };
            // Measure an unconstrained inner panel, not the widget host whose height
            // ComfyUI sets from computeSize. This permits shrinking as well as growing.
            const host = document.createElement('div');
            // Clip both paint and hit testing to the rectangle allocated by ComfyUI.
            // The inner root remains naturally sized so it can still be measured.
            // Empty host space must not intercept canvas gestures.
            host.style.cssText = 'position:relative;box-sizing:border-box;width:100%;height:100%;min-width:0;min-height:0;max-width:100%;overflow:hidden;clip-path:inset(0);contain:paint;pointer-events:none';
            host.append(root);
            let contentHeight = 1, fitQueued = false, fitting = false;
            const panel = node.addDOMWidget('references_panel', 'magik_refs', host, {
                serialize: false, hideOnZoom: false,
                getMinHeight: () => contentHeight,
                getMaxHeight: () => contentHeight,
            });
            panel.computeSize = width => [width || node.size?.[0] || defaultWidth, contentHeight];
            scheduleFit = () => {
                if (fitQueued || removed) return;
                fitQueued = true;
                requestAnimationFrame(() => {
                    fitQueued = false;
                    if (removed || fitting || !root.isConnected || !root.offsetWidth || node.flags?.collapsed) return;
                    // offsetHeight/scrollHeight are in CSS pixels, unaffected by canvas zoom.
                    const measured = Math.ceil(Math.max(root.offsetHeight, root.scrollHeight));
                    if (!measured) return;
                    fitting = true;
                    try {
                        contentHeight = measured;
                        const width = node.size?.[0] || defaultWidth;
                        const computed = node.computeSize();
                        const height = Math.ceil(computed[1]);
                        if (Math.abs((node.size?.[1] || 0) - height) > 1) node.setSize([width, height]);
                        node.setDirtyCanvas(true, true);
                    } finally { fitting = false; }
                });
            };
            const resizeObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(scheduleFit);
            resizeObserver?.observe(root);
            const resized = node.onResize;
            node.onResize = function () { const value = resized?.apply(this, arguments); scheduleFit(); return value; };
            const configured = node.onConfigure;
            node.onConfigure = function () { const value = configured?.apply(this, arguments);
                // Freeze persistence until the saved UI state is re-applied, so load-time refreshes cannot overwrite it.
                const savedUi = arguments[0]?.properties?.magik_ui; uiLocked = true;
                node.properties ??= {}; resetCycle(); repeatToggle.checked = node.properties.magik_avoid_repeats === true; queueToggle.checked = node.properties.magik_randomize_on_queue === true; updateCardsVisibility();
                if (node.outputs && !node.outputs.some(output => output.name === 'description' && output.type === 'STRING')) node.addOutput('description', 'STRING');
                if (node.outputs && !node.outputs.some(output => output.name === 'Name' && output.type === 'STRING')) node.addOutput('Name', 'STRING');
                titleInput.value = titleField.value || ''; descriptionInput.value = descriptionField.value || ''; undoStack.length = redoStack.length = 0; inputCaptures.fill(null);
                requestAnimationFrame(() => {
                    for (let i = node.inputs.length - 1; i >= 0; i--) if (Number(/^image_(\d+)$/.exec(node.inputs[i].name)?.[1]) > portCount) node.removeInput(i);
                    restoreUi(savedUi); uiLocked = false;
                    setCount(readExtra().length + portCount);
                }); return value; };
            const onRemoved = node.onRemoved;
            node.onRemoved = function () { removed = true; queueRandomizers.delete(queueEntry); presets.dispose(); resizeObserver?.disconnect(); folderPicker.remove(); view.close(); return onRemoved?.apply(this, arguments); };
            // Group the controls into sections and put them in reading order. This only re-parents elements that
            // already exist, so the behaviour code above does not care where they sit.
            const section = (className, heading, ...children) => {
                const box = document.createElement('div'); box.className = `section ${className}`;
                if (heading) { const title = document.createElement('div'); title.className = 'section-title'; title.textContent = heading; box.append(title); }
                box.append(...children); return box;
            };
            selectionRow.insertBefore(undoButton, redoButton);                       // Undo before Redo
            for (const button of root.querySelectorAll('button')) {
                const text = button.textContent.trim();
                if (text === 'Randomize' || text === 'Save') button.classList.add('primary');
                else if (text === 'Delete') button.classList.add('danger');
            }
            const options = document.createElement('div'); options.className = 'options';
            queueRow.className = 'toggle'; repeatRow.className = 'toggle'; options.append(queueRow, repeatRow);
            const collectionTitle = document.createElement('strong'); collectionTitle.textContent = 'Collection';
            counter.className = 'count'; collectionRow.classList.add('collection-row'); collectionRow.prepend(collectionTitle); collectionRow.append(cardsToggle);
            root.append(titleRow, status,
                section('outputs', 'Outputs', mosaic, selectionRow, options),
                section('collection', null, collectionRow, folderRow, pathRow, grid),
                section('details', null, descriptionRow),
                presets.section);
            node.setSize([Math.max(defaultWidth, node.size?.[0] || 0), node.computeSize()[1]]); setCount(readExtra().length + portCount); scheduleFit(); presets.fetchPresets();
            return result;
        };
    },
});