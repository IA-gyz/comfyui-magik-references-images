// Magik References Images — full-size image viewer dialog.
import { element } from './core.js';
import { fullImage } from './util.js';

export function createViewer(fields) {
                let viewer = null;
                const closeViewer = () => { viewer?.remove(); viewer = null; };
                const openViewer = (path, index, label = '') => {
                    if (!path) return;
                    closeViewer();
                    viewer = document.createElement('dialog');
                    viewer.style.cssText = 'width:94vw;height:92vh;max-width:1600px;background:#181b22;color:#eee;border:1px solid #65718a;border-radius:10px;padding:14px';
                    const entries = fields.map((field, i) => ({path: field.value, index: i})).filter(item => item.path);
                    let current = entries.findIndex(item => item.path === path && item.index === index);
                    if (current < 0) current = entries.findIndex(item => item.path === path);
                    if (current < 0) { entries.unshift({path, index, label}); current = 0; }
                    const bar = element('div', viewer); bar.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:16px';
                    const caption = element('span', bar); caption.style.cssText = 'flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
                    let captionBase = '';
                    const close = element('button', bar, 'Close'); close.onclick = closeViewer; close.setAttribute('aria-label', 'Close viewer');
                    close.style.cssText = 'order:3;background:#3a4050;color:#e8ecf2;border:1px solid #566075;border-radius:6px;padding:6px 14px;font-size:12px;cursor:pointer';
                    const stage = element('div', viewer); stage.style.cssText = 'position:relative;width:100%;height:calc(100% - 40px);margin-top:10px;overflow:hidden;touch-action:none';
                    const image = element('img', stage);
                    image.style.cssText = 'display:block;width:100%;height:100%;object-fit:contain;transform-origin:center;user-select:none';
                    image.draggable = false;
                    let zoom = 1, panX = 0, panY = 0, drag = null;
                    const zoomLabel = element('span', bar);
                    zoomLabel.style.cssText = 'order:2;white-space:nowrap;font-size:12px;color:#9aa4b2';
                    const applyView = () => {
                        const width = stage.clientWidth || stage.offsetWidth;
                        const height = stage.clientHeight || stage.offsetHeight;
                        const fit = image.naturalWidth && image.naturalHeight
                            ? Math.min(width / image.naturalWidth, height / image.naturalHeight) : 1;
                        const maxX = Math.max(0, ((image.naturalWidth || width) * fit * zoom - width) / 2);
                        const maxY = Math.max(0, ((image.naturalHeight || height) * fit * zoom - height) / 2);
                        panX = Math.max(-maxX, Math.min(maxX, panX));
                        panY = Math.max(-maxY, Math.min(maxY, panY));
                        image.style.transform = `translate(${panX}px,${panY}px) scale(${zoom})`;
                        image.style.cursor = zoom > 1 ? (drag ? 'grabbing' : 'grab') : 'zoom-in';
                        zoomLabel.textContent = `${Math.round(zoom * 100)}% · Wheel: zoom · Drag: pan · Double-click: reset`;
                    };
                    const resetView = () => { zoom = 1; panX = panY = 0; drag = null; applyView(); };
                    image.onload = () => { applyView(); if (image.naturalWidth) { caption.textContent = `${captionBase} · ${image.naturalWidth} × ${image.naturalHeight} px`; caption.title = caption.textContent; } };
                    stage.addEventListener('wheel', event => {
                        event.preventDefault(); event.stopPropagation();
                        const nextZoom = Math.max(1, Math.min(16, zoom * Math.exp(-event.deltaY * (event.deltaMode === 1 ? 0.04 : 0.002))));
                        const rect = stage.getBoundingClientRect();
                        const x = event.clientX - rect.left - rect.width / 2;
                        const y = event.clientY - rect.top - rect.height / 2;
                        panX = x - (x - panX) * nextZoom / zoom;
                        panY = y - (y - panY) * nextZoom / zoom;
                        zoom = nextZoom; applyView();
                    }, {passive: false});
                    image.addEventListener('dblclick', event => { event.preventDefault(); event.stopPropagation(); resetView(); });
                    image.addEventListener('pointerdown', event => {
                        if (event.button !== 0 || zoom <= 1) return;
                        event.preventDefault(); event.stopPropagation();
                        drag = {id: event.pointerId, x: event.clientX, y: event.clientY};
                        image.setPointerCapture(event.pointerId); applyView();
                    });
                    image.addEventListener('pointermove', event => {
                        if (!drag || drag.id !== event.pointerId) return;
                        panX += event.clientX - drag.x; panY += event.clientY - drag.y;
                        drag.x = event.clientX; drag.y = event.clientY; applyView();
                    });
                    const endDrag = event => {
                        if (!drag || drag.id !== event.pointerId) return;
                        drag = null;
                        if (image.hasPointerCapture(event.pointerId)) image.releasePointerCapture(event.pointerId);
                        applyView();
                    };
                    image.addEventListener('pointerup', endDrag);
                    image.addEventListener('pointercancel', endDrag);
                    image.addEventListener('lostpointercapture', () => { drag = null; applyView(); });
                    const previous = element('button', stage, '❮'); previous.setAttribute('aria-label', 'Previous image'); previous.title = 'Previous image (Left arrow)';
                    const next = element('button', stage, '❯'); next.setAttribute('aria-label', 'Next image'); next.title = 'Next image (Right arrow)';
                    const arrowStyle = 'position:absolute;top:50%;transform:translateY(-50%);z-index:2;border:1px solid #8793a8;border-radius:8px;background:#1a202cdd;color:white;font-size:36px;padding:12px;cursor:pointer';
                    previous.style.cssText = arrowStyle + ';left:8px'; next.style.cssText = arrowStyle + ';right:8px';
                    const render = () => {
                        resetView();
                        const entry = entries[current]; const name = entry.label || `Image ${entry.index + 1}`; image.src = fullImage(entry.path); image.alt = name;
                        captionBase = `${name} · ${current + 1} / ${entries.length} · ${entry.path}`; caption.textContent = captionBase; caption.title = captionBase;
                        previous.disabled = next.disabled = entries.length < 2;
                    };
                    const move = delta => { current = (current + delta + entries.length) % entries.length; render(); };
                    previous.onclick = event => { event?.stopPropagation(); move(-1); };
                    next.onclick = event => { event?.stopPropagation(); move(1); };
                    viewer.addEventListener('keydown', event => {
                        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                            event.preventDefault(); event.stopPropagation(); move(event.key === 'ArrowLeft' ? -1 : 1);
                        }
                    });
                    render();
                    viewer.addEventListener('cancel', event => { event.preventDefault(); closeViewer(); });
                    viewer.addEventListener('click', event => { if (event.target === viewer) closeViewer(); });
                    document.body.append(viewer); viewer.showModal(); close.focus();
                };
    return { open: openViewer, close: closeViewer };
}
