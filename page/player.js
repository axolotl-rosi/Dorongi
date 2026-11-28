/**
 * 엔트리 실행 화면 자리에 들어가는 EniwanVM 실행기.
 *
 * 엔트리의 조작 바를 흉내내지 않는다. EniwanVM은 "같은 작품을 더 빠르게"가 전부이므로
 * 화면도 그쪽을 보여 준다 — 무대 위에 티어/FPS, 아래에 렌더·로직 Hz와 터보를 바로
 * 돌릴 수 있는 콘솔. 정지/일시정지는 있지만 중앙에 두지 않았다.
 *
 * 이 파일이 하는 일의 순서:
 *   1. graphql로 작품을 읽는다            (entry-project.js)
 *   2. 분석 + 컴파일                       (vendor/eniwanvm/runtime.js의 load)
 *   3. **관문**에서 "이 작품을 얹어도 되나"를 묻는다 (gate.js)
 *      → 안 되면 엔트리 원본으로 돌려보낸다. 빈 무대를 띄우지 않는다.
 *   4. 되면 무대를 붙이고 입력을 연결한다
 */

import { EniwanRuntime, normalizeTurboSetting } from '../vendor/eniwanvm/runtime.js';
export { normalizeTurboSetting };
import { normalizeProject } from '../vendor/eniwanvm/project.js';
import { fetchWork, projectThumbnailCandidates } from './entry-project.js';
import { createExtensionReader } from './extension-read.js';
import { readCurrentEntryProject } from './current-project.js';
import { mountUpdateNotice } from './update-notice.js';
import { fetchNickname } from './entry-user.js';
import { decideGate, hasProjectBlocks } from './gate.js';
import { mountFileAsk } from './file-ask.js';
import { mountKeyboardToast, canShowNumpadNotice } from './keyboard-toast.js';
import { runtimeDiagnostics } from './diagnostics.js';

/** `HOST_NICKNAME` — vendor/eniwanvm/isa.js와 같은 번호여야 한다. */
const HOST_NICKNAME = 17;
const CHEVRON = '<svg class="ev-chevron" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 4 Q1.5 3.5 2.5 3.5 L9.5 3.5 Q10.5 3.5 10 4.5 L6.5 8.5 Q6 9 5.5 8.5 Z"/></svg>';
const DORONGI_VERSION = '5.10.27';
const DORONGI_BUILD = '20261128.text-play2';

const ICON = {
    play: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.8 3.2 12.6 8l-7.8 4.8Z"/></svg>',
    pause: '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="4" y="3.2" width="2.8" height="9.6" rx=".9"/>'
        + '<rect x="9.2" y="3.2" width="2.8" height="9.6" rx=".9"/></svg>',
    stop: '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3.5" y="3.5" width="9" height="9" rx="1.6"/></svg>',
    undo: '<svg viewBox="0 0 16 16" aria-hidden="true" class="ev-stroke">'
        + '<path d="M5.2 4.2 2.8 6.6 5.2 9"/><path d="M3.2 6.6h5.1a4 4 0 0 1 4 4"/></svg>',
    full: '<svg viewBox="0 0 16 16" aria-hidden="true" class="ev-stroke">'
        + '<path d="M2.8 6V2.8H6M13.2 6V2.8H10M2.8 10v3.2H6M13.2 10v3.2H10"/></svg>',
    exitFull: '<svg viewBox="0 0 16 16" aria-hidden="true" class="ev-stroke">'
        + '<path d="M6 2.8V6H2.8M10 2.8V6h3.2M6 13.2V10H2.8M10 13.2V10h3.2"/></svg>',
    settings: '<svg viewBox="0 0 16 16" aria-hidden="true" class="ev-stroke">'
        + '<path d="M2.5 4h4M9.5 4h4M2.5 8h7M12.5 8h1M2.5 12h2M7.5 12h6"/>'
        + '<circle cx="8" cy="4" r="1.4"/><circle cx="11" cy="8" r="1.4"/><circle cx="6" cy="12" r="1.4"/></svg>',
    sound: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 6h2.4l3-2.5v9l-3-2.5H2.5Z"/>'
        + '<path d="M10 5.2c1.5 1.5 1.5 4.1 0 5.6M11.8 3.5c2.4 2.4 2.4 6.6 0 9" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>',
    muted: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 6h2.4l3-2.5v9l-3-2.5H2.5Z"/>'
        + '<path d="m10.2 6 3.2 4M13.4 6l-3.2 4" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>',
    close: '<svg viewBox="0 0 16 16" aria-hidden="true" class="ev-stroke"><path d="m3.5 3.5 9 9M12.5 3.5l-9 9"/></svg>',
};

// Small, labelled icons supplement text; controls remain readable without them.
Object.assign(ICON, {
    auto: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m8 1 1.7 4.8L15 8l-5.3 2.2L8 15l-1.7-4.8L1 8l5.3-2.2Z"/></svg>',
    on: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3 8 3 3 7-7"/></svg>',
    off: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 4 8 8M12 4l-8 8"/></svg>',
    desktop: '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="2" width="13" height="9" rx="1"/><path d="M8 11v3M5 14h6"/></svg>',
    tablet: '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3" y="1.5" width="10" height="13" rx="1.5"/><path d="M7 12h2"/></svg>',
    mobile: '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="4.5" y="1.5" width="7" height="13" rx="1.5"/><path d="M7 12h2"/></svg>',
    timer: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="9" r="5.5"/><path d="M6 1h4M8 1v2M8 6v3l2 1"/></svg>',
    bolt: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m9 1-6 8h4l-1 6 7-9H9Z"/></svg>',
});

let settingsControlSequence = 0;

export const TURBO = Array.from({ length: 33 }, (_, i) => i - 16).filter(value => value !== 0);
export const COMPUTE_LEVELS = [1, 2, 3, 4, 5];
const THEMES = [
    ['fog', 'Fog', 'fog-dark'],
    ['sage', 'Sage', 'sage-dark'],
    ['oat', 'Oat', 'oat-dark'],
    ['dusty-rose', 'Dusty Rose', 'dusty-rose-dark'],
    ['iris', 'Iris', 'iris-dark'],
    ['deep-teal', 'Deep Teal', 'deep-teal-dark'],
    ['rose-pine', 'Rose', 'rose-pine-dark'],
    ['catppuccin', 'Mocha', 'catppuccin-dark'],
    ['solarized', 'Solar', 'solarized-dark'],
];
const LEGACY_PALETTES = Object.freeze({
    plum: 'dusty-rose', teal: 'deep-teal', stone: 'oat', cloud: 'fog',
    blue: 'fog', clay: 'iris', cyan: 'deep-teal', indigo: 'iris',
    ruby: 'dusty-rose', orange: 'oat',
});
export function normalizeAppearance(source = {}) {
    source = source && typeof source === 'object' ? source : {};
    const legacy = typeof source.theme === 'string' ? source.theme : '';
    const legacyKey = legacy === 'navy' ? 'cloud' : legacy.replace(/-dark$/, '');
    const palette = value => {
        const id = LEGACY_PALETTES[value] ?? value;
        return THEMES.some(([key]) => key === id) ? id : null;
    };
    return {
        themeMode: ['light', 'dark'].includes(source.themeMode) ? source.themeMode :
            palette(legacyKey) && (legacy === 'navy' || legacy.endsWith('-dark')) ? 'dark' : 'light',
        themePalette: palette(source.themePalette) ?? palette(legacyKey) ?? 'fog',
    };
}

const fmtInt = (n) => Math.round(n).toLocaleString('ko-KR');

function el(tag, className, parent) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    parent?.appendChild(node);
    return node;
}

function iconButton(parent, className, label, icon) {
    const button = el('button', `ev-btn ${className}`, parent);
    button.type = 'button';
    button.title = label;
    button.setAttribute('aria-label', label);
    button.innerHTML = icon;
    return button;
}

function dropdown(parent, label, values, format, initial, onPick) {
    const wrap = el('label', 'ev-select-field', parent);
    el('span', 'ev-select-label', wrap).textContent = label;
    const select = el('select', 'ev-select', wrap);
    select.setAttribute('aria-label', label);
    for (const value of values) {
        const option = el('option', '', select);
        option.value = String(value);
        option.textContent = format(value);
    }
    select.value = String(initial);
    select.onchange = () => onPick(Number(select.value));
    return { select: (value) => { select.value = String(value); }, node: select };
}

function numberField(parent, label, initial, onPick) {
    const wrap = el('label', 'ev-select-field ev-number-field', parent);
    el('span', 'ev-select-label', wrap).textContent = label;
    const input = el('input', 'ev-number-input', wrap);
    input.setAttribute('aria-label', label);
    const unit = el('span', 'ev-number-unit', wrap);
    unit.setAttribute('aria-hidden', 'true');
    unit.textContent = '×';
    input.type = 'number';
    input.min = '-16';
    input.max = '16';
    input.step = '1';
    input.value = String(initial);
    const commit = () => {
        const value = normalizeTurboSetting(Math.round(Number(input.value)));
        input.value = String(value);
        onPick(value);
    };
    input.onchange = commit;
    input.onblur = commit;
    return { select: (value) => { input.value = String(value); }, node: input };
}

function describeSetting(control, copy, label) {
    control.setAttribute('aria-label', label);
    const hint = copy.querySelector('small');
    if (hint) {
        hint.id ||= `ev-setting-hint-${++settingsControlSequence}`;
        control.setAttribute('aria-describedby', hint.id);
    }
}

function settingRange(parent, label, description, initial, onPick) {
    const field = el('label', 'ev-setting-row ev-setting-range-row', parent);
    const copy = el('span', 'ev-setting-copy', field);
    el('strong', '', copy).textContent = label;
    if (description) el('small', '', copy).textContent = description;
    const value = el('output', 'ev-setting-range-value', field);
    const input = el('input', 'ev-setting-range', field);
    input.type = 'range';
    input.min = '0';
    input.max = '100';
    input.step = '1';
    input.value = String(initial);
    const apply = () => {
        value.textContent = `${input.value}%`;
        onPick(Number(input.value));
    };
    value.textContent = `${input.value}%`;
    input.oninput = apply;
    input.onchange = apply;
    describeSetting(input, copy, label);
    return input;
}

function settingSelect(parent, label, description, options, initial, onPick) {
    const field = el('div', 'ev-setting-row', parent);
    const copy = el('span', 'ev-setting-copy', field);
    el('strong', '', copy).textContent = label;
    if (description) el('small', '', copy).textContent = description;
    const picker = el('div', 'ev-setting-picker', field);
    const button = el('button', 'ev-setting-select', picker);
    button.type = 'button';
    button.setAttribute('aria-haspopup', 'listbox');
    button.setAttribute('aria-expanded', 'false');
    button.setAttribute('aria-label', label);
    describeSetting(button, copy, label);
    const root = parent.closest('.ev-player');
    const menu = el('div', 'ev-setting-menu', root || picker);
    menu.id = `ev-setting-menu-${++settingsControlSequence}`;
    button.setAttribute('aria-controls', menu.id);
    menu.setAttribute('role', 'listbox');
    menu.setAttribute('aria-label', label);
    menu.hidden = true;
    let value = String(initial);
    const labels = new Map(options.map(([key, text]) => [String(key), text]));
    const paint = () => {
        button.textContent = labels.get(value) ?? value;
        for (const option of menu.children) {
            option.classList.toggle('is-selected', option.dataset.value === value);
            option.setAttribute('aria-selected', option.dataset.value === value ? 'true' : 'false');
        }
    };
    let animation = null;
    let generation = 0;
    const close = () => {
        if (menu.hidden || menu.dataset.popupState === 'closing') return;
        const ticket = ++generation;
        const pose = getComputedStyle(menu);
        const start = { opacity: pose.opacity, transform: pose.transform };
        animation?.cancel();
        button.setAttribute('aria-expanded', 'false');
        menu.dataset.popupState = 'closing';
        animation = menu.animate([start,{opacity:0,transform:'translateY(-4px)'}],
            {duration:180,easing:'cubic-bezier(.3,0,.3,1)',fill:'both'});
        animation.finished.then(() => { if (ticket === generation) { menu.hidden = true; menu.classList.remove('is-open'); animation.cancel(); } }).catch(()=>{});
    };
    const open = () => {
        ++generation;
        const pose = getComputedStyle(menu);
        const start = menu.hidden ? {opacity:0,transform:'translateY(-4px)'} : {opacity:pose.opacity,transform:pose.transform};
        animation?.cancel();
        menu.hidden = false;
        menu.dataset.popupState = 'open';
        menu.classList.add('is-open');
        const box = button.getBoundingClientRect(), host = (root || picker).getBoundingClientRect();
        const width = Math.min(Math.max(box.width, 160), host.width - 16);
        menu.style.position = 'absolute';
        menu.style.width = `${width}px`;
        menu.style.maxHeight = `${Math.max(60, host.height - 24)}px`;
        menu.style.left = `${Math.max(8, Math.min(box.right - host.left - width, host.width - width - 8))}px`;
        menu.style.top = `${Math.max(8, Math.min(box.bottom - host.top + 4, host.height - menu.offsetHeight - 8))}px`;
        button.setAttribute('aria-expanded', 'true');
        animation = menu.animate([start,{opacity:1,transform:'translateY(0)'}],
            {duration:210,easing:'cubic-bezier(.25,.8,.25,1)',fill:'both'});
    };
    for (const [key, text] of options) {
        const option = el('button', 'ev-setting-option', menu);
        option.type = 'button';
        option.setAttribute('role', 'option');
        option.dataset.value = String(key);
        option.textContent = text;
        option.onclick = () => {
            value = String(key);
            paint();
            close();
            onPick(value);
            button.focus({ preventScroll: true });
        };
    }
    Object.defineProperty(button, 'value', {
        get: () => value,
        set: (next) => { value = String(next); paint(); },
    });
    button.onclick = () => (menu.hidden || menu.dataset.popupState === 'closing' ? open() : close());
    picker.addEventListener('focusout', () => setTimeout(() => {
        if (!picker.contains(document.activeElement) && !menu.contains(document.activeElement)) close();
    }, 0));
    (root || picker).addEventListener('pointerdown', event => { if (!picker.contains(event.target) && !menu.contains(event.target)) close(); });
    menu.addEventListener('focusout', () => setTimeout(() => { if (!menu.contains(document.activeElement) && !picker.contains(document.activeElement)) close(); }, 0));
    (root || picker).addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && !menu.hidden) { event.preventDefault(); event.stopPropagation(); close(); button.focus(); }
    });
    paint();
    return button;
}

/** Direct choices use real radios: arrow keys, labels and checked state are native. */
// Geometry follows the chosen cell, including the full-width automatic row.
// The marker never participates in layout, so resizing cannot move the controls.
function movingChoice(container, options, isSelected) {
    container.classList.add('ev-moving-choices');
    const marker = el('span', 'ev-selection-indicator', container);
    marker.setAttribute('aria-hidden', 'true');
    marker.hidden = true;
    let frame = 0, disposed = false;
    const sync = (animate = true) => {
        if (disposed) return;
        const selected = options.find(isSelected);
        if (!selected || !selected.offsetWidth || !selected.offsetHeight) return;
        const first = marker.hidden;
        cancelAnimationFrame(frame);
        marker.style.transition = first || !animate ? 'none' : '';
        marker.style.width = `${selected.offsetWidth}px`;
        marker.style.height = `${selected.offsetHeight}px`;
        marker.style.transform = `translate(${selected.offsetLeft}px,${selected.offsetTop}px)`;
        marker.hidden = false;
        if (first || !animate) frame = requestAnimationFrame(() => { marker.style.transition = ''; });
    };
    const observer = new ResizeObserver(() => sync(false));
    observer.observe(container);
    container._evSelectionSync = sync;
    sync(false);
    return {
        sync,
        dispose() {
            disposed = true; cancelAnimationFrame(frame); observer.disconnect();
            delete container._evSelectionSync; marker.remove();
        },
    };
}

function settingSegments(parent, label, description, options, initial, onPick) {
    const field = el('div', 'ev-setting-row ev-setting-stacked', parent);
    const copy = el('div', 'ev-setting-copy', field);
    const id = `ev-setting-${++settingsControlSequence}`;
    const title = el('strong', '', copy);
    title.id = `${id}-label`;
    title.textContent = label;
    const group = el('div', 'ev-segments', field);
    group.setAttribute('role', 'radiogroup');
    group.setAttribute('aria-labelledby', title.id);
    if (description) {
        const hint = el('small', '', copy);
        hint.id = `${id}-hint`;
        hint.textContent = description;
        group.setAttribute('aria-describedby', hint.id);
    }
    group.style.setProperty('--ev-segment-count', String(options.length));
    const inputs = [];
    for (const [key, text, icon] of options) {
        const option = el('label', 'ev-segment', group);
        const input = el('input', 'ev-segment-input', option);
        input.type = 'radio';
        input.autocomplete = 'off';
        input.name = id;
        input.value = String(key);
        input.checked = String(key) === String(initial);
        const face = el('span', 'ev-segment-face', option);
        if (icon) el('span', 'ev-segment-icon', face).innerHTML = icon;
        el('span', '', face).textContent = text;
        input.addEventListener('change', () => { if (input.checked) { group.style.setProperty('--ev-selected-index', String(inputs.indexOf(input))); onPick(input.value); group._evSelectionSync?.(); } });
        inputs.push(input);
    }
    Object.defineProperty(group, 'value', {
        get: () => inputs.find((input) => input.checked)?.value ?? '',
        set: (next) => { for (const input of inputs) input.checked = input.value === String(next); group.style.setProperty('--ev-selected-index', String(Math.max(0, inputs.findIndex(input => input.checked)))); group._evSelectionSync?.(); },
    });
    group.style.setProperty('--ev-selected-index', String(Math.max(0, inputs.findIndex(input => input.checked))));
    return group;
}

function settingNumber(parent, label, description, initial, onPick) {
    const field = el('label', 'ev-setting-row', parent);
    const copy = el('span', 'ev-setting-copy', field);
    el('strong', '', copy).textContent = label;
    el('small', '', copy).textContent = description;
    const control = el('span', 'ev-setting-number', field);
    const input = el('input', 'ev-number-input', control);
    input.type = 'number';
    input.min = '-16';
    input.max = '16';
    input.step = '1';
    input.value = String(initial);
    input.setAttribute('aria-label', label);
    describeSetting(input, copy, label);
    input.addEventListener('change', () => {
        const value = normalizeTurboSetting(Math.round(Number(input.value)));
        input.value = String(value);
        onPick(value);
    });
    return input;
}

function settingToggle(parent, label, description, checked, onPick) {
    const field = el('label', 'ev-setting-row', parent);
    const copy = el('span', 'ev-setting-copy', field);
    el('strong', '', copy).textContent = label;
    if (description) el('small', '', copy).textContent = description;
    const input = el('input', 'ev-setting-check', field);
    input.type = 'checkbox';
    input.autocomplete = 'off';
    input.checked = checked;
    const visual = el('span', 'ev-switch', field);
    input.onchange = () => onPick(input.checked);
    visual.setAttribute('aria-hidden', 'true');
    describeSetting(input, copy, label);
    return input;
}

export function recommendedComputeLevel(analysis, program = null) {
    const m = analysis?.metrics || {};
    const peak = Math.max(Number(m.tickCost) || 0, Number(m.startCost) || 0);
    const pen = Number(m.penPerTick) || 0;
    const fill = Number(m.fillPerTick) || 0;
    const objects = Number(m.objects) || 0;
    if (isExtremeComputeWork(analysis)) return 5;
    // Recursive scans have no finite expansion count. A handful of pen ops
    // can still emit hundreds of thousands of pixels after function re-entry.
    const recursiveRenderer = m.recursive && (pen > 0 || fill > 0)
        && Number(m.sourceWork?.nodes ?? m.blocks) >= 1000
        && Number(m.sourceWork?.functions ?? m.functions) >= 4;
    const certifiedScan = (program?.progressiveScanFunctions?.length || 0) > 0;

    // A 12k-face OBJ viewer belongs in the heavy band, not the emergency
    // ceiling.  Pen/fill volume catches data-driven renderers whose compact
    // block source understates the work performed after list expansion.
    if (pen >= 2_000 || fill >= 1_000 || peak >= 1_000_000) return 4;
    const work=m.sourceWork || {};
    const numericRenderer=work.drawingSites>0 && (work.maxLoopDepth>0 || m.recursive) && work.numericOps>=12;
    const bulkLists=work.listReads>=3 && work.referencedListItems>=5000;
    if (numericRenderer && work.numericOps>=24 && work.referencedListItems>=30000 && bulkLists) return 4;
    if (recursiveRenderer || certifiedScan || (numericRenderer
        && (bulkLists || (work.numericOps>=60 && (work.maxLoopDepth>=2 || m.recursive))))) return 3;
    if (numericRenderer && (work.maxLoopDepth>=2 || m.recursive)) return 2;
    // Large generated sprite/physics programs can look huge to the static
    // expander while their hot functions are handled by the native tier. Do
    // not turn a few-sprite, non-pen work into a level-4 recommendation solely
    // because analysis reached its expansion ceiling.
    if (pen === 0 && fill === 0 && objects <= 12 && !m.recursive) return peak < 8_000 ? 1 : 2;
    if (peak < 12_000 && pen < 40 && fill < 20 && objects <= 30) return 1;
    if (peak < 150_000 && pen < 500 && fill < 250) return 2;
    return 3;
}

export function isExtremeComputeWork(analysis) {
    const m = analysis?.metrics || {};
    const peak = Math.max(Number(m.tickCost) || 0, Number(m.startCost) || 0);
    // Level 5 is an explicit last-resort band for workloads well beyond large
    // 3D viewers: multi-million-dispatch recursive/truncated programs. Runtime
    // jitter alone must never promote an ordinary project into this band.
    return peak >= 2_000_000 && (Boolean(m.recursive) || Boolean(m.analysisTruncated));
}

function requestVersionCheck() {
    if (typeof window === 'undefined' || !location?.origin || location.origin === 'null') {
        return Promise.resolve({ required: false });
    }
    return new Promise((resolve) => {
        const id = `vc${Date.now()}${Math.random()}`;
        let done = false;
        const finish = (result) => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            window.removeEventListener('message', onReply);
            resolve(result || { required: false });
        };
        const onReply = (event) => {
            if (event.source !== window || event.origin !== location.origin) return;
            const data = event.data;
            if (data?.__eniwanvm === 'version-check-answer' && data.id === id) {
                finish(data.result);
            }
        };
        const timer = setTimeout(() => finish({ required: false }), 2500);
        window.addEventListener('message', onReply);
        window.postMessage({ __eniwanvm: 'version-check-ask', id }, location.origin);
    });
}

/**
 * @param {HTMLElement} host 가로챈 iframe 바로 뒤에 꽂힌 자리
 * @param {string} projectId
 * @param {string|null} groupId
 * @param {{computeLevel:number, turbo:number, force:boolean}} settings
 * @param {(reason:string)=>void} onFallback 관문이 막았을 때 — 호출자가 원본으로 돌린다
 */
export function mountPlayer(host, projectId, groupId, settings, onFallback, initialSource = null) {
    let updateBlocked = false;
    const versionCheckPromise = requestVersionCheck();
    const root = el('div', 'ev-player is-idle has-image-actions', host);
    let updateNotice;
    let updateNoticeDismissed = false;
    const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const layerTransitions = new Map();
    // The logical state changes immediately. Only the presentation continues fading out.
    function transitionLayer(layer, visible, card = null, blur = false, replay = false) {
        const previous = layerTransitions.get(layer);
        if (previous?.visible === visible && !replay) return;
        const interrupted = previous?.animations.some(animation => animation.playState === 'running');
        const opacity = interrupted || replay ? getComputedStyle(layer).opacity : (visible ? '0' : '1');
        const transform = interrupted ? getComputedStyle(card || layer).transform : null;
        const oldBlur = interrupted || replay ? getComputedStyle(layer).backdropFilter : null;
        previous?.animations.forEach(animation => animation.cancel());
        const state = { visible, animations: [] };
        layerTransitions.set(layer, state);
        const wasHidden = layer.hidden;
        layer.hidden = !visible;
        layer.classList.toggle('is-leaving', !visible);
        if (reducedMotion() || (!visible && wasHidden && !interrupted)) {
            layer.classList.remove('is-leaving');
            return;
        }
        const timing = { duration: visible ? 340 : 220, easing: visible ? 'cubic-bezier(.16,1,.3,1)' : 'cubic-bezier(.4,0,.8,.4)', fill: 'both' };
        const from = { opacity };
        const to = { opacity: visible ? '1' : '0' };
        if (!card) {
            from.transform = transform && transform !== 'none' ? transform : (visible ? 'translateY(-8px)' : 'translateY(0)');
            to.transform = visible ? 'translateY(0)' : 'translateY(6px)';
        }
        if (blur) {
            from.backdropFilter = oldBlur && oldBlur !== 'none' ? oldBlur : `blur(${visible ? 0 : 8}px)`;
            to.backdropFilter = `blur(${visible ? 8 : 0}px)`;
        }
        state.animations.push(layer.animate([from, to], timing));
        if (card) state.animations.push(card.animate([
            { opacity: replay ? '0' : opacity, transform: replay ? 'translateY(16px) scale(.98)' : transform && transform !== 'none' ? transform : (visible ? 'translateY(16px) scale(.98)' : 'translateY(0) scale(1)') },
            { opacity: visible ? '1' : '0', transform: visible ? 'translateY(0) scale(1)' : 'translateY(12px) scale(.985)' },
        ], timing));
        Promise.all(state.animations.map(animation => animation.finished)).then(() => {
            if (layerTransitions.get(layer) !== state) return;
            layer.classList.remove('is-leaving');
            layer.hidden = !visible;
            state.animations.forEach(animation => animation.cancel());
            state.animations = [];
        }).catch(() => { /* A newer transition owns the layer after interruption. */ });
    }


    // 페이지의 뷰 코드는 자기 컨테이너에서 이벤트를 받아 화면을 다시 그린다. 우리
    // 콘솔의 클릭이 거기까지 올라가면 무대가 통째로 갈아 끼워지고 실행기가 처음부터
    // 다시 올라간다 — 눌러도 표지가 안 사라지고 누를 때마다 작품을 다시 불러오던
    // 원인이 이것이다. 우리 핸들러는 전부 더 안쪽에 있어 먼저 실행되고, 여기서 멈춘다.
    //
    // `pointerup`은 일부러 뺐다. 무대 밖에서 손을 떼는 경우를 window에서 받아야 해서
    // (아래 onPointerUp) 여기서 막으면 버튼이 눌린 채로 남는다.
    for (const type of [
        'click', 'dblclick', 'mousedown', 'mouseup', 'pointerdown',
        'keydown', 'keyup', 'wheel', 'contextmenu',
    ]) {
        root.addEventListener(type, (e) => e.stopPropagation());
    }

    let settingsWheelFrame = 0;
    let settingsWheelTop = 0;
    const cancelSettingsWheel = () => {
        cancelAnimationFrame(settingsWheelFrame);
        settingsWheelFrame = 0;
    };
    root.addEventListener('wheel', (event) => {
        if (event.ctrlKey || event.metaKey) return; // Keep browser zoom available.
        event.preventDefault();
        let node = event.target instanceof Element ? event.target : null;
        const unit = event.deltaMode === 1 ? 20 : event.deltaMode === 2 ? root.clientHeight : 1;
        while (node && node !== root) {
            const css = getComputedStyle(node);
            const y = /auto|scroll/.test(css.overflowY) && node.scrollHeight > node.clientHeight;
            const x = /auto|scroll/.test(css.overflowX) && node.scrollWidth > node.clientWidth;
            if (y || x) {
                if (node.classList.contains('ev-settings-body') && y && event.deltaY && event.deltaMode !== 2 &&
                    (event.deltaMode === 1 || Math.abs(event.deltaY) >= 80) && !event.deltaX) {
                    const step = Math.max(-56, Math.min(56, event.deltaY * unit));
                    const start = node.scrollTop;
                    const top = settingsWheelFrame ? settingsWheelTop : start;
                    cancelSettingsWheel();
                    settingsWheelTop = Math.max(0, Math.min(node.scrollHeight - node.clientHeight, top + step));
                    if (reducedMotion()) {
                        node.scrollTop = settingsWheelTop;
                        break;
                    }
                    const startedAt = performance.now();
                    const move = (now) => {
                        const progress = Math.max(0, Math.min(1, (now - startedAt) / 145));
                        const eased = 1 - (1 - progress) ** 3;
                        node.scrollTop = start + (settingsWheelTop - start) * eased;
                        settingsWheelFrame = progress < 1 && root.isConnected ? requestAnimationFrame(move) : 0;
                    };
                    settingsWheelFrame = requestAnimationFrame(move);
                    break;
                }
                cancelSettingsWheel();
                node.scrollBy({ top: y ? event.deltaY * unit : 0, left: x ? event.deltaX * unit : 0, behavior: 'instant' });
                break;
            }
            node = node.parentElement;
        }
    }, { passive: false });

    const stageWrap = el('div', 'ev-stage-wrap', root);
    // 키는 무대가 포커스를 가진 동안만 작품 것이다. 페이지에는 자기 입력칸이 있다.
    stageWrap.tabIndex = 0;

    const canvas = el('canvas', 'ev-stage', stageWrap);
    const textLayer = el('div', 'ev-texts', stageWrap);
    const bubbleLayer = el('div', 'ev-bubbles', stageWrap);
    const variableLayer = el('div', 'ev-variables', stageWrap);

    const askLayer = el('div', 'ev-ask', stageWrap);
    askLayer.hidden = true;
    const askCard = el('form', 'ev-ask-card', askLayer);
    const askQuestion = el('div', 'ev-ask-question', askCard);
    const askRow = el('div', 'ev-ask-row', askCard);
    const askInput = el('input', 'ev-ask-input', askRow);
    askInput.type = 'text'; askInput.autocomplete = 'off';
    const askSubmit = el('button', 'ev-ask-submit', askRow);
    askSubmit.type = 'submit'; askSubmit.textContent = '확인';

    const hud = el('div', 'ev-hud', stageWrap);
    const tierChip = el('span', 'ev-chip', hud);
    tierChip.textContent = `Dorongi v${DORONGI_VERSION}`;
    root.dataset.eniwanvmBuild = `${DORONGI_VERSION}+${DORONGI_BUILD}`;
    const fpsPill = el('span', 'ev-fps', hud);
    fpsPill.textContent = '—';

    const cover = el('div', 'ev-cover', stageWrap);
    const coverArt = el('div', 'ev-cover-art', cover);
    const coverCard = el('section', 'ev-cover-card', cover);
    coverCard.hidden = true;
    const coverLogo = el('img', 'ev-cover-logo', coverCard);
    coverLogo.src = new URL('../Dorongi.png', import.meta.url).href;
    coverLogo.alt = 'Dorongi';
    const coverDescription = el('p', 'ev-cover-description', coverCard);
    coverDescription.textContent = '엔트리 작품을 더 빠르고 안정적으로 실행합니다.';
    const coverLine = el('p', 'ev-cover-line', coverCard);
    coverLine.textContent = '작품을 불러오는 중…';
    const coverUpdate = el('div', 'ev-cover-update', coverCard);
    coverUpdate.hidden = true;
    const coverUpdateTitle = el('strong', 'ev-cover-update-title', coverUpdate);
    const coverUpdateBody = el('p', 'ev-cover-update-body', coverUpdate);
    const coverUpdateLink = el('a', 'ev-cover-update-link', coverUpdate);
    coverUpdateLink.target = '_blank';
    coverUpdateLink.rel = 'noreferrer';
    coverUpdateLink.textContent = '새 버전으로 업데이트';
    coverUpdateLink.hidden = true;
    const coverStats = el('div', 'ev-cover-stats', coverCard);
    const coverNotice = el('div', 'ev-cover-notices', coverCard);
    coverNotice.hidden = true;
    const coverAlert = el('button', 'ev-cover-alert', coverCard);
    coverAlert.type = 'button';
    coverAlert.hidden = true;
    const coverOptions = el('div', 'ev-cover-options', coverCard);
    const coverFooter = el('div', 'ev-cover-footer', coverCard);
    const goButton = el('button', 'ev-go', coverFooter);
    goButton.type = 'button';
    goButton.hidden = true;
    goButton.setAttribute('aria-label', '시작하기');
    goButton.innerHTML = `${ICON.play}<span>시작하기</span>`;
    const coverQuick = el('div', 'ev-cover-quick', coverFooter);
    const coverBoost = el('button', 'ev-engine-control', coverQuick);
    coverBoost.type = 'button';
    coverBoost.hidden = true;
    coverBoost.setAttribute('role', 'switch');
    el('span', '', coverBoost).textContent = '부스트 모드';
    el('span', 'ev-control-track', coverBoost).setAttribute('aria-hidden', 'true');
    const coverSettings = el('button', 'ev-cover-settings', coverFooter);
    coverSettings.type = 'button';
    coverSettings.disabled = true;
    coverSettings.innerHTML = `${ICON.settings}<span>설정</span>`;

    const pauseOverlay = el('div', 'ev-pause-overlay', stageWrap);
    pauseOverlay.hidden = true;
    const pauseCard = el('button', 'ev-pause-card', pauseOverlay);
    pauseCard.type = 'button';
    pauseCard.setAttribute('aria-label', '일시정지됨. 이어하기');
    const pauseLogo = el('img', 'ev-pause-logo', pauseCard);
    pauseLogo.src = new URL('../Dorongi.png', import.meta.url).href;
    pauseLogo.alt = 'Dorongi';
    const pauseTitle = el('span', 'ev-pause-title', pauseCard);
    pauseTitle.textContent = '일시정지됨';
    const resumeFromPause = (event) => {
        if (event) {
            event.preventDefault();
            event.stopPropagation();
        }
        startWork();
    };
    pauseOverlay.addEventListener('click', resumeFromPause);

    const dock = el('div', 'ev-dock', root);
    const dockLeft = el('div', 'ev-dock-side', dock);
    const playButton = iconButton(dockLeft, 'ev-play', '시작하기', ICON.play);
    const stopButton = iconButton(dockLeft, 'ev-stop', '정지하기', ICON.stop);
    playButton.classList.add('ev-control-btn');
    stopButton.classList.add('ev-control-btn');
    el('span', '', playButton).textContent = '시작하기';
    stopButton.innerHTML = `${ICON.stop}<span>정지하기</span>`;
    playButton.disabled = true;
    stopButton.disabled = true;

    const dockMid = el('div', 'ev-dock-mid', dock);
    const dockRight = el('div', 'ev-dock-side ev-dock-right', dock);
    const originButton = el('button', 'ev-engine-control ev-dock-origin', dockRight);
    originButton.type = 'button';
    originButton.textContent = '원본으로 실행';
    originButton.title = '엔트리 원본 실행기로 전환';
    const volumeControl = el('div', 'ev-volume', dockRight);
    const volumeIcon = iconButton(volumeControl, 'ev-volume-icon', '음량 조절', ICON.sound);
    const volumePopover = el('div', 'ev-volume-popover', volumeControl);
    volumePopover.hidden = true;
 const volumeSlider = el('div', 'ev-volume-slider', volumePopover);
 const volumeInput = el('input', 'ev-volume-input', volumeSlider);
    volumeInput.type = 'range';
    volumeInput.min = '0';
    volumeInput.max = '100';
    volumeInput.step = '1';
    volumeInput.setAttribute('aria-label', '음량');
 const volumeValue = el('output', 'ev-volume-value', volumeSlider);
 volumeValue.setAttribute('aria-hidden', 'true');
    const fullButton = iconButton(dockRight, 'ev-full', '전체화면', ICON.full);
    const settingsButton = iconButton(dockRight, 'ev-settings', '설정', ICON.settings);

    const errorBox = el('div', 'ev-error', root);
    errorBox.hidden = true;

    let runtime = null;
    let disposed = false;
    versionCheckPromise.then(info => {
        if (disposed) return;
        updateNotice = mountUpdateNotice(root, info, DORONGI_VERSION);
        if (updateNoticeDismissed) updateNotice.dismiss?.();
    });
    let booted = false;
    let stopped = false;
    let loadGeneration = 0;
    let lastStats = null;
    let reportedFirstFrame = false;
    let diagnosticGraphics = null;
    function recordDiagnostic(phase) {
        if (disposed) return;
        root.dataset.eniwanvmPhase = phase;
        const report = runtimeDiagnostics(runtime, globalThis, diagnosticGraphics);
        if (runtime?.gl) diagnosticGraphics = report.graphics;
        window.postMessage({ __eniwanvm: 'diagnostic', build: DORONGI_BUILD, phase,
            report: JSON.stringify(report) }, location.origin);
    }
    let computeSelect = null;
    let speedSelect = null;
    let coverCompute = null;
    let coverTierSelection = null;
    let coverTurbo = null;
    let coverDororong = null;
    let settingsDororong = null;
    let variableMonitors = [];
    let tableMonitors = [];
    let autoOverloadSamples = 0;
    let autoSevereSamples = 0;
    let previousPressureOverruns = 0;
    let launchWarning = null;
    const pressureWarning = el('button','ev-pressure-warning',dockRight);
    pressureWarning.type = 'button'; pressureWarning.hidden = true;
    pressureWarning.textContent = '계산 지연 · 설정';
    pressureWarning.onclick = () => openSettings(executionSettings,settingsCompute.closest('.ev-setting-row'));
    function resetPressureWarning() {
        autoOverloadSamples = 0;
        autoSevereSamples = 0;
        previousPressureOverruns = Number(runtime?.vm?.stats.overruns) || 0;
        pressureWarning.hidden = true;
    }

    const bubbleNodes = new Map();
    const textNodes = new Map();

    const savedCompute = Math.max(0, Math.min(5, Math.round(Number(settings.computeLevel) || 0)));
    const detectedTouch = navigator.maxTouchPoints > 0 || 'ontouchstart' in window;
    const detectedDevice = /Mobi|Android|iPhone/i.test(navigator.userAgent)
        ? 'mobile' : (detectedTouch && Math.min(screen.width, screen.height) < 900 ? 'tablet' : 'desktop');
    const current = {
        ...settings,
        computeSetting: savedCompute, // 0은 작품 분석에 따른 자동 추천
        computeLevel: savedCompute || 3,
        turbo: normalizeTurboSetting(settings.turbo),
        // Eniwan's fast execution is independent from Entry's project-visible
        // "boost mode" flag. A normal Entry player reports this as off; only
        // report on when the user explicitly selected it.
        boostMode: settings.boostMode === true,
        ...normalizeAppearance(settings),
        deviceMode: ['auto', 'desktop', 'tablet', 'mobile'].includes(settings.deviceType)
            ? settings.deviceType : 'auto',
        touchMode: ['auto', 'on', 'off'].includes(settings.touchMode) ? settings.touchMode : 'auto',
        renderMode: ['auto', '60', '120', 'max'].includes(settings.renderMode)
            ? settings.renderMode : 'auto',
        renderQuality: ['auto', '1', '0.75', '0.5'].includes(settings.renderQuality)
            ? settings.renderQuality : '1',
        tessMode: ['auto', 'on', 'off'].includes(settings.tessMode) ? settings.tessMode : 'auto',
        dutMode: ['auto', 'on', 'off'].includes(settings.dutMode) ? settings.dutMode : settings.dutMode === true ? 'on' : settings.dutMode === false ? 'off' : 'auto',
        dororongMode: settings.dororongMode === true,
        axolotlMode: settings.axolotlMode === true,
        diagnostics: settings.diagnostics === true,
        volume: Math.max(0, Math.min(100, Math.round(Number(settings.volume ?? 100)))),
    };

    const resolvedEnvironment = () => ({
        boostMode: current.boostMode,
        deviceType: current.deviceMode === 'auto' ? detectedDevice : current.deviceMode,
        touchSupported: current.touchMode === 'auto' ? detectedTouch : current.touchMode === 'on',
    });
    const applyEnvironment = () => runtime?.setEnvironment(resolvedEnvironment());
    const applyRenderMode = () => {
        const hz = current.renderMode === '60' ? 60 : current.renderMode === '120' ? 120 : 0;
        runtime?.setRenderHz(hz);
    };
    const applyRenderQuality = () => {
        runtime?.setRenderQuality(current.renderQuality);
        if (runtime?.vm && !runtime.running) runtime.renderStaticFrame();
    };
    const isDororongActive = () => current.turbo > 1 || current.dororongMode;
    const syncDororongMode = () => {
        const active = isDororongActive();
        const automatic = current.turbo > 1;
        runtime?.setDororongMode(active);
        root.dataset.dororongMode = active ? 'on' : 'off';
        for (const input of [settingsDororong, coverDororong]) {
            if (!input) continue;
            input.checked = active;
            input.disabled = automatic;
            input.title = automatic ? `${current.turbo}배속에서 자동 활성화됨` : '1배속 수동 설정';
            input.closest('label')?.classList.toggle('is-auto', automatic);
        }
    };
    const persistSettings = (patch) => {
        updateSettingsSummary();
        window.postMessage({
        __eniwanvm: 'settings-save',
        settings: patch ?? {
            computeLevel: current.computeSetting,
            turbo: current.turbo,
            force: current.force === true,
            boostMode: current.boostMode,
            deviceType: current.deviceMode,
            touchMode: current.touchMode,
            renderMode: current.renderMode,
            renderQuality: current.renderQuality,
            tessMode: current.tessMode,
            dutMode: current.dutMode,
            dororongMode: current.dororongMode,
            axolotlMode: current.axolotlMode,
            preserveLoopYield: current.preserveLoopYield === true,
            diagnostics: current.diagnostics,
            volume: current.volume,
        },
        }, location.origin);
    };

    const settingsShade = el('div', 'ev-settings-shade', stageWrap);
    settingsShade.hidden = true;
    const settingsPanel = el('aside', 'ev-settings-panel', settingsShade);
    settingsPanel.setAttribute('role', 'dialog');
    settingsPanel.setAttribute('aria-modal', 'true');
    settingsPanel.setAttribute('aria-label', 'Dorongi 설정');
    const settingsHead = el('header', 'ev-settings-head', settingsPanel);
    const settingsHeading = el('div', 'ev-settings-heading', settingsHead);
    const settingsTitle = el('h3', '', settingsHeading);
    const overviewToggle = el('button', 'ev-overview-toggle', settingsTitle);
    overviewToggle.type = 'button';
    let overviewMotionTimer = 0;
    overviewToggle.innerHTML = `<span>설정</span>${CHEVRON}`;
    overviewToggle.setAttribute('aria-expanded', 'true');
    overviewToggle.setAttribute('aria-label', '설정 요약 접기');
    const overviewContent = el('div', 'ev-overview-content', settingsHeading);
    overviewContent.id = `ev-overview-${++settingsControlSequence}`;
    overviewToggle.setAttribute('aria-controls', overviewContent.id);
    const overviewInner = el('div', 'ev-overview-inner', overviewContent);
    overviewToggle.onclick = () => {
        const collapsed = overviewToggle.getAttribute('aria-expanded') === 'true';
        overviewToggle.setAttribute('aria-expanded', String(!collapsed));
        overviewToggle.setAttribute('aria-label', collapsed ? '설정 요약 펼치기' : '설정 요약 접기');
        overviewContent.dataset.collapsed = String(collapsed);
        overviewContent.setAttribute('aria-hidden', String(collapsed));
        overviewInner.inert = collapsed;
        clearTimeout(overviewMotionTimer);
        if (!reducedMotion()) {
            overviewContent.dataset.animating = '1';
            overviewMotionTimer = setTimeout(() => { delete overviewContent.dataset.animating; }, 300);
        } else delete overviewContent.dataset.animating;
    };
    overviewContent.addEventListener('transitionend', event => {
        if (event.target === overviewContent && event.propertyName === 'grid-template-rows') {
            clearTimeout(overviewMotionTimer); delete overviewContent.dataset.animating;
        }
    });
    const settingsSummary = el('div', 'ev-settings-current', overviewInner);
    const summaryPrimary = el('div', 'ev-settings-overview', settingsSummary);
    const summaryValues = ['연산', '배속', '처리 방식'].map(label => {
        const item = el('button', 'ev-summary-metric', summaryPrimary);
        item.type = 'button'; item.dataset.label = label;
        item.title = `${label} 설정으로 이동`;
        el('span', '', item).textContent = label;
        const value = el('strong', 'ev-summary-value', item);
        el('span', 'ev-summary-count', value);
        return value;
    });
    const environmentOverview = el('div', 'ev-environment-overview', settingsSummary);
    const environmentToggle = el('button', 'ev-environment-toggle', environmentOverview);
    environmentToggle.type = 'button';
    environmentToggle.innerHTML = `<span>실행 환경</span><span class="ev-environment-caption">가속 · 호환 · 기기</span>${CHEVRON}`;
    environmentToggle.setAttribute('aria-expanded', 'false');
    environmentToggle.setAttribute('aria-label', '실행 환경 요약 펼치기');
    const environmentContent = el('div', 'ev-environment-content', environmentOverview);
    environmentContent.id = `ev-environment-${++settingsControlSequence}`;
    environmentContent.dataset.collapsed = 'true';
    environmentContent.setAttribute('aria-hidden', 'true');
    environmentToggle.setAttribute('aria-controls', environmentContent.id);
    const environmentInner = el('div', 'ev-environment-inner', environmentContent);
    environmentInner.inert = true;
    environmentToggle.onclick = () => {
        const expanded = environmentToggle.getAttribute('aria-expanded') !== 'true';
        environmentToggle.setAttribute('aria-expanded', String(expanded));
        environmentToggle.setAttribute('aria-label', `실행 환경 요약 ${expanded ? '접기' : '펼치기'}`);
        environmentContent.dataset.collapsed = String(!expanded);
        environmentContent.setAttribute('aria-hidden', String(!expanded));
        environmentInner.inert = !expanded;
    };
    const summaryEnvironment = el('div', 'ev-settings-modes', environmentInner);
    const summaryModes = el('div', 'ev-mode-badges', summaryEnvironment);
  summaryModes.setAttribute('aria-label', '실행 가속과 호환 설정');
    const summaryCompatibility = el('div', 'ev-compatibility-badges', summaryEnvironment);
    summaryCompatibility.setAttribute('aria-label', '호환 환경');
    const summaryReported = el('div', 'ev-reported-badges', summaryEnvironment);
  summaryReported.setAttribute('aria-label', '작품에 전달하는 환경');
    const summaryDororong = el('button', '', summaryModes);
    const summaryAxolotl = el('button', '', summaryModes);
    const summaryTess = el('button', '', summaryCompatibility);
    const summaryDut = el('button', '', summaryCompatibility);
 const summaryBoost = el('button', '', summaryReported);
 const summaryDevice = el('button', '', summaryReported);
 const summaryTouch = el('button', '', summaryReported);
    for (const button of [summaryDororong, summaryAxolotl, summaryTess, summaryDut, summaryBoost, summaryDevice, summaryTouch]) button.type = 'button';
    const makeSummaryBadge = ([button, label]) => {
        button.dataset.label = label;
        el('span', 'ev-badge-label', button).textContent = `${label} `;
        const value = el(label === '터치' ? 'strong' : 'span', 'ev-summary-value', button);
        el('span', 'ev-summary-count', value);
        return value;
    };
    const modeSummaryValues = [
        [summaryDororong, '도로롱'], [summaryAxolotl, 'AXOLOTL'],
        [summaryTess, 'TessVM'], [summaryDut, 'DutScript'],
    ].map(makeSummaryBadge);
    const reportedSummaryValues = [
        [summaryBoost, '부스트'], [summaryDevice, '기기'], [summaryTouch, '터치'],
    ].map(makeSummaryBadge);

    for (const [row, label] of [[summaryModes, '가속'], [summaryCompatibility, '호환 환경'], [summaryReported, '환경 인식']]) {
        const caption = el('span', 'ev-summary-label'); caption.textContent = label; row.prepend(caption);
    }

    const settingsClose = iconButton(settingsHead, 'ev-settings-close', '설정 닫기', ICON.close);
    settingsClose.style.order = '1';
    settingsHead.prepend(settingsClose);
    const searchLabel = el('label', 'ev-settings-search');
    const searchLabelText = el('span', 'ev-sr-only', searchLabel);
    searchLabelText.textContent = '설정 검색';
    const settingsSearch = el('input', '', searchLabel);
    settingsSearch.type = 'search';
    settingsSearch.placeholder = '설정 찾기 · 배속, 터치, 호환성…';
    const settingsNav = el('nav', 'ev-settings-nav');
    settingsNav.setAttribute('aria-label', '설정 카테고리 바로가기');
    const settingsBody = el('div', 'ev-settings-body', settingsPanel);
    const settingsEmpty = el('p', 'ev-settings-empty', settingsBody);
    settingsEmpty.textContent = '일치하는 설정이 없습니다. 다른 검색어를 입력해 보세요.';
    settingsEmpty.setAttribute('role', 'status');
    settingsEmpty.hidden = true;

    function isDutEnvironmentActive() {
        return current.dutMode === 'on' || (current.dutMode === 'auto' && Boolean(runtime?.program?.usesDutScript || runtime?.program?.hasDutCapabilityProbe || runtime?.program?.dutStartupImageProbes?.length));
    }

    function applyDutEnvironment() {
        const program = runtime?.program;
        const probeOnly = current.dutMode === 'auto' && Boolean(program?.dutStartupImageProbes?.length)
            && !program?.usesDutScript && !program?.hasDutCapabilityProbe;
        runtime?.setDutCompatibility(isDutEnvironmentActive(), probeOnly);
    }

    function updateSummaryValue(node, value) {
        const text = node.firstElementChild;
        if (text.textContent === value) return;
        const previous = text.textContent;
        node._evCountAnimations?.forEach(animation => animation.cancel());
        delete node.dataset.previous;
        text.textContent = value;
        const button = node.parentElement;
        button.setAttribute('aria-label', button.classList.contains('ev-summary-metric')
            ? `${button.dataset.label}: ${value}. 설정으로 이동` : `${button.dataset.label} ${value}`);
        if (!previous || settingsShade.hidden || node.closest('[inert]') || reducedMotion()) return;
        node.dataset.previous = previous;
        const leave = node.animate([
            {opacity:1,transform:'translateY(0)'},
            {opacity:0,transform:'translateY(7px)'},
        ], {duration:220,easing:'cubic-bezier(.3,0,.6,1)',fill:'forwards',pseudoElement:'::before'});
        const enter = text.animate([
            {opacity:0,transform:'translateY(-8px)',offset:0},
            {opacity:1,transform:'translateY(1px)',offset:.75},
            {opacity:1,transform:'translateY(0)',offset:1},
        ], {duration:300,easing:'cubic-bezier(.22,.75,.3,1)'});
        node._evCountAnimations = [leave, enter];
        Promise.all([leave.finished, enter.finished]).then(() => {
            if (node._evCountAnimations?.[1] !== enter) return;
            delete node.dataset.previous; node._evCountAnimations = null;
            leave.cancel(); enter.cancel();
        }).catch(()=>{});
    }

    function updateRecommendedBorders() {
        const recommended = recommendedComputeLevel(runtime?.analysis, runtime?.program);
        const automatic = current.computeSetting === 0;
        for (const option of settingsCompute.querySelectorAll('.ev-segment')) {
            option.classList.toggle('is-recommended', automatic && option.querySelector('input').value === String(recommended));
        }
        for (const button of coverOptions.querySelectorAll('.ev-cover-tier')) {
            button.classList.toggle('is-recommended', automatic && button.dataset.value === String(recommended));
        }
    }

    function updateSettingsSummary() {
        updateSummaryValue(summaryValues[0], `${current.computeLevel}단계`);
        updateSummaryValue(summaryValues[1], current.turbo < 0 ? `1/${-current.turbo}배` : `${current.turbo}배`);
        updateSummaryValue(summaryValues[2], current.preserveLoopYield ? '틱 단위' : '연속');
        updateRecommendedBorders();
        updateSummaryValue(modeSummaryValues[0], isDororongActive() ? '켜짐' : '꺼짐');
        summaryDororong.classList.toggle('is-on', isDororongActive());
        updateSummaryValue(modeSummaryValues[1], current.axolotlMode ? '켜짐' : '꺼짐');
        summaryAxolotl.classList.toggle('is-on', current.axolotlMode);
        const tessActive = current.tessMode === 'on' || (current.tessMode === 'auto' && runtime?.program?.usesTessVM);
        updateSummaryValue(modeSummaryValues[2], tessActive ? '켜짐' : '꺼짐');
        updateSummaryValue(modeSummaryValues[3], isDutEnvironmentActive() ? '켜짐' : '꺼짐');
        summaryTess.classList.toggle('is-on', Boolean(tessActive));
        summaryDut.classList.toggle('is-on', isDutEnvironmentActive());
        summaryTess.title = `TessVM 호환 환경: ${tessActive ? '적용 중' : '미적용'} · 눌러서 설정`;
        summaryDut.title = `DutScript 호환 환경: ${isDutEnvironmentActive() ? '적용 중' : '미적용'} · 눌러서 설정`;
 const reported = resolvedEnvironment();
 updateSummaryValue(reportedSummaryValues[0], reported.boostMode ? '켜짐' : '꺼짐');
    summaryBoost.classList.toggle('is-on', reported.boostMode);
 updateSummaryValue(reportedSummaryValues[1], {desktop:'PC',tablet:'태블릿',mobile:'스마트폰'}[reported.deviceType] || reported.deviceType);
 updateSummaryValue(reportedSummaryValues[2], reported.touchSupported ? '가능' : '불가');
 for (const badge of [summaryBoost, summaryDevice, summaryTouch]) badge.title = '작품에 전달하는 환경 · 눌러서 설정';
        for (const [control, automatic, detected] of [
            [deviceModeSelect, current.deviceMode === 'auto', detectedDevice],
            [touchModeSelect, current.touchMode === 'auto', detectedTouch ? 'on' : 'off'],
            [tessModeSelect, current.tessMode === 'auto', tessActive ? 'on' : 'off'],
            [dutModeSelect, current.dutMode === 'auto', isDutEnvironmentActive() ? 'on' : 'off'],
        ]) for (const option of control.querySelectorAll('.ev-segment')) {
            option.classList.toggle('is-detected', automatic && option.querySelector('input').value === detected);
        }

    }


    const settingsSections = [];
    function settingsSection(title,description,open=false) {
        const details=el('details','ev-settings-section',settingsBody);
        details.open=open;settingsSections.push(details);
        const summary=el('summary','',details);
        el('strong','',summary).textContent=title;
        if(description)el('small','',summary).textContent=description;
        summary.insertAdjacentHTML('beforeend',CHEVRON);
        summary.setAttribute('aria-expanded',String(open));
        const group=el('div','ev-settings-group',details);
        let requestedOpen=open,animation=null;
        details._evSetOpen=visible=>{
            animation?.cancel();animation=null;requestedOpen=visible;
            delete details.dataset.animating;details.open=visible;summary.setAttribute('aria-expanded',String(visible));
        };
        summary.addEventListener('click',event=>{
            event.preventDefault();
            const currentHeight=details.open?group.getBoundingClientRect().height:0;
            const style = getComputedStyle(group);
            const currentPadding=details.open?style.paddingBottom:'0px';
            const currentOpacity=details.open?style.opacity:'0';
            const currentTransform=details.open?style.transform:'translateY(-3px)';
            animation?.cancel();
            requestedOpen=!requestedOpen;
            if(reducedMotion()){details._evSetOpen(requestedOpen);return;}
            details.open=true;details.dataset.animating='1';
            summary.setAttribute('aria-expanded',String(requestedOpen));
            const current=group.animate([
                {height:`${currentHeight}px`,paddingBottom:currentPadding,opacity:currentOpacity,transform:currentTransform},
                {height:requestedOpen?`${group.scrollHeight}px`:'0px',paddingBottom:requestedOpen?'11px':'0px',opacity:requestedOpen?1:0,transform:requestedOpen?'translateY(0)':'translateY(-3px)'},
            ],{duration:220,easing:'cubic-bezier(.22,1,.36,1)',fill:'both'});
            animation=current;
            current.finished.then(()=>{
                if(animation!==current)return;
                details.open=requestedOpen;delete details.dataset.animating;
                current.cancel();animation=null;
            }).catch(()=>{});
        });
        return group;
    }

    const executionSettings = settingsSection('실행', '연산 단계 · 배속 · 처리 방식', true);
    const settingsCompute = settingSegments(executionSettings, '연산 단계',
        '자동은 작품에 맞는 단계를 선택해요. 높은 단계는 더 많은 연산과 캐시를 허용해요.',
        [['0', '자동 추천'], ...COMPUTE_LEVELS.map((v) => [String(v), `${v}단계`])],
        String(current.computeSetting), (value) => {
            current.computeSetting = Number(value);
            current.computeLevel = current.computeSetting || recommendedComputeLevel(runtime?.analysis, runtime?.program);
            runtime?.setComputeLevel(current.computeLevel);
            computeSelect?.select(current.computeLevel);
            coverCompute?.select(current.computeLevel);
            applyRenderMode();
            persistSettings();
        });
    settingsCompute.classList.add('ev-compute-segments');
    const computeSelection = movingChoice(settingsCompute, [...settingsCompute.querySelectorAll('.ev-segment')], option => option.querySelector('input').checked);
    const settingsTurbo = settingNumber(executionSettings, '실행 배속',
        '1~16은 빠르게, -1~-16은 느리게 실행해요. -4는 4배 느리게, 0은 기본 속도예요.', current.turbo, (value) => {
            current.turbo = normalizeTurboSetting(value);
            runtime?.setTurbo(current.turbo);
            syncDororongMode();
            speedSelect?.select(current.turbo);
            coverTurbo?.select(current.turbo);
            persistSettings();
        });
    settingsDororong = settingToggle(executionSettings, '도로롱 모드',
        '한 프레임의 처리 시간 안에서 여러 계산을 묶어 실행해요. ‘연속 처리’와 함께 쓰면 계산 사이 대기도 줄여요.',
        isDororongActive(), (value) => {
            if (current.turbo > 1) return;
            current.dororongMode = value;
            syncDororongMode();
            persistSettings();
        });
    const preserveLoopYieldToggle = settingSegments(executionSettings, '실행 처리 방식',
        '틱 단위 처리는 틱 사이의 대기를 유지해요. 연속 처리는 계산 사이의 대기를 줄여요.',
        [['keep', '틱 단위 처리'], ['fast', '연속 처리']], current.preserveLoopYield ? 'keep' : 'fast', (value) => {
            current.preserveLoopYield = value === 'keep';
            runtime?.setPreserveLoopYield?.(current.preserveLoopYield);
            persistSettings();
        });
    executionSettings.insertBefore(preserveLoopYieldToggle.closest('.ev-setting-row'), settingsTurbo.closest('.ev-setting-row'));

    const displaySettings = settingsSection('화면·소리', '화면 갱신 · 화질 · 음량');
    const themeMode = settingSegments(displaySettings, '밝기', '',
        [['light', '라이트'], ['dark', '다크']], current.themeMode, value => saveAppearance('themeMode', value));
    themeMode.classList.add('ev-theme-mode');
    themeMode.parentElement.classList.remove('ev-setting-stacked');
    const themeSelect = settingSegments(displaySettings, '색 테마', '',
        THEMES.map(([id, name]) => [id, name]), current.themePalette, value => saveAppearance('themePalette', value));
    themeSelect.classList.add('ev-theme-palette');
    for (const input of themeSelect.querySelectorAll('input')) input.parentElement.dataset.swatch = input.value;
    function saveAppearance(key, value) {
        applyAppearance({ [key]: value });
        persistSettings({ [key]: value });
    }
    function applyAppearance({ themeMode: mode, themePalette: palette }) {
        if (mode !== undefined) {
            current.themeMode = mode;
            root.dataset.mode = mode;
            themeMode.value = mode;
        }
        if (palette !== undefined) {
            current.themePalette = palette;
            root.dataset.palette = palette;
            themeSelect.value = palette;
        }
    }
    applyAppearance(current);
    const renderModeSelect = settingSelect(displaySettings, '화면 표시 속도',
        '화면을 갱신하는 횟수예요. 작품의 진행 속도와는 별개예요.',
        [['auto', '자동'], ['60', '60 fps'], ['120', '120 fps'], ['max', '제한 없음']],
        current.renderMode, (value) => {
            current.renderMode = value;
            applyRenderMode();
            persistSettings();
        });
    const renderQualitySelect = settingSelect(displaySettings, '화면 선명도',
        '선명함과 화면 처리 부담을 조절해요. 무대 크기는 그대로예요.',
        [['auto', '자동'], ['1', '선명 100%'], ['0.75', '균형 75%'], ['0.5', '성능 50%']],
        current.renderQuality, (value) => {
            current.renderQuality = value;
            applyRenderQuality();
            persistSettings();
        });

    const volumeSetting = settingRange(displaySettings, '음량',
        '작품 전체의 소리 크기를 조절해요.', current.volume, (value) => {
            current.volume = value;
            volumeInput.value = String(value); paintVolumeValue();
            volumeIcon.innerHTML = value === 0 ? ICON.muted : ICON.sound;
            runtime?.setVolume?.(value);
            persistSettings();
        });

    const diagnosticsToggle = settingToggle(displaySettings, '성능 정보 표시',
        '화면과 연산의 갱신 횟수를 표시해요. 자세한 수치는 진단에서 볼 수 있어요.', current.diagnostics, (value) => {
            current.diagnostics = value;
            root.classList.toggle('show-diagnostics', value);
            persistSettings();
        });
    const fullSettingsButton = el('button', 'ev-setting-action', displaySettings);
    fullSettingsButton.type = 'button';
    fullSettingsButton.textContent = '전체화면 전환';

    const environmentSettings = settingsSection('호환성·실행 환경', 'TessVM · DutScript · 기기 인식');
    environmentSettings.appendChild(coverNotice);
    const boostToggle = settingToggle(environmentSettings, 'Entry 부스트 인식',
        '부스트 모드를 켰을 때의 실행 결과를 보여줘요. 실행 가속은 도로롱·AXOLOTL에서 설정해요.',
        current.boostMode, setBoostMode);
    const deviceModeSelect = settingSegments(environmentSettings, '기기 인식', `자동 감지 결과: ${detectedDevice === 'desktop' ? 'PC' : detectedDevice === 'tablet' ? '태블릿' : '스마트폰'}`,
        [['auto', '자동', ICON.auto], ['desktop', 'PC', ICON.desktop], ['tablet', '태블릿', ICON.tablet], ['mobile', '스마트폰', ICON.mobile]],
        current.deviceMode, (value) => {
            current.deviceMode = value;
            applyEnvironment();
            persistSettings();
        });
    const touchModeSelect = settingSegments(environmentSettings, '터치 인식', `자동 감지 결과: ${detectedTouch ? '사용 가능' : '사용 불가'}`,
        [['auto', '자동', ICON.auto], ['on', '가능', ICON.on], ['off', '불가', ICON.off]],
        current.touchMode, (value) => {
            current.touchMode = value;
            applyEnvironment();
            persistSettings();
        });

    const tessModeSelect = settingSegments(environmentSettings, 'TessVM 환경',
        '전용 변수와 마우스·휠 입력을 연결해요. 자동은 작품에서 사용 여부를 감지해요.',
        [['auto', '자동', ICON.auto], ['on', '켬', ICON.on], ['off', '끔', ICON.off]],
        current.tessMode, (value) => {
            current.tessMode = value;
            runtime?.setTessCompatibility(value);
            persistSettings();
            if (runtime?.program) configureEnvironmentNotices(runtime.program);
        });
    const dutModeSelect = settingSegments(environmentSettings, 'DutScript 환경',
        '작품의 실행 환경 확인 코드를 감지해요. 적용하면 DutScript 환경으로 응답해요.',
        [['auto', '자동', ICON.auto], ['on', '켬', ICON.on], ['off', '끔', ICON.off]],
        current.dutMode, (value) => {
            current.dutMode = value;
            applyDutEnvironment();
            persistSettings();
            if (runtime?.program) configureEnvironmentNotices(runtime.program);
        });
    environmentSettings.prepend(tessModeSelect.closest('.ev-setting-row'), dutModeSelect.closest('.ev-setting-row'));
    const advancedSettings = settingsSection('고급 설정', 'AXOLOTL · 강제 실행');
    const axolotlModeToggle = settingToggle(advancedSettings, 'AXOLOTL MODE',
        '반복 대기를 더 줄여 무거운 계산에 집중해요. 게임의 움직임은 달라질 수 있어요.',
        current.axolotlMode, (value) => {
            current.axolotlMode = value;
            runtime?.setAxolotlMode(value);
            persistSettings();
        });
    const forceToggle = settingToggle(advancedSettings, '미지원 블록 건너뛰기',
        '지원하지 않는 블록을 빼고 실행해요. 작품이 다르게 동작할 수 있어요.',
        current.force === true, (value) => {
            current.force = value;
            persistSettings();
        });
    function applyRecommendedLevel() {
        const level = recommendedComputeLevel(runtime?.analysis, runtime?.program);
        current.computeSetting = level; current.computeLevel = level;
        runtime?.setComputeLevel(level); settingsCompute.value = String(level);
        computeSelect?.select(level); coverCompute?.select(level);
        updateSettingsSummary(); persistSettings();
    }
    const coverOrigin = el('button', 'ev-engine-control ev-cover-origin', coverQuick);
    coverOrigin.type = 'button'; coverOrigin.textContent = '원본으로 실행';
    coverOrigin.onclick = () => originButton.click();


    const diagnosticsSettings = settingsSection('진단', '실행 상태와 호환성');
    const diagnosticReadout = el('dl', 'ev-diagnostic-readout', diagnosticsSettings);
    diagnosticReadout.innerHTML = '<div><dt>화면 제출</dt><dd data-ev-diag="fps">—</dd></div>'
        + '<div><dt>내용 갱신</dt><dd data-ev-diag="content">—</dd></div>'
        + '<div><dt>완료 로직</dt><dd data-ev-diag="tick">—</dd></div>'
        + '<div><dt>프레임</dt><dd data-ev-diag="frame">—</dd></div>'
        + '<div><dt>렌더 해상도</dt><dd data-ev-diag="resolution">—</dd></div>'
        + '<div><dt>권장 연산 단계</dt><dd data-ev-diag="tier">—</dd></div>'
        + '<div><dt>표시 면</dt><dd data-ev-diag="faces">—</dd></div>';
    const diagNodes = {
        fps: diagnosticReadout.querySelector('[data-ev-diag="fps"]'),
        content: diagnosticReadout.querySelector('[data-ev-diag="content"]'),
        tick: diagnosticReadout.querySelector('[data-ev-diag="tick"]'),
        frame: diagnosticReadout.querySelector('[data-ev-diag="frame"]'),
        tier: diagnosticReadout.querySelector('[data-ev-diag="tier"]'),
        faces: diagnosticReadout.querySelector('[data-ev-diag="faces"]'),
        resolution: diagnosticReadout.querySelector('[data-ev-diag="resolution"]'),
    };

    function scrollSettingsTo(target, center = false) {
        if (!target) return;
        cancelSettingsWheel();
        const box = settingsBody.getBoundingClientRect();
        const item = target.getBoundingClientRect();
        const inset = center ? Math.max(0, (settingsBody.clientHeight - item.height) / 2) : 8;
        settingsBody.scrollTo({ top: settingsBody.scrollTop + item.top - box.top - inset, behavior: reducedMotion() ? 'instant' : 'smooth' });
    }
    const aliases = new Map([
        ['연산 단계', '성능 프로필 연산 규모 처리량 단계 tier compute budget'],
        ['반복문 처리', '틱 양보 틱양보 루프 loop yield 모션 물리 애니메이션 너무 빠름 너무 빨라 원래 속도 반복 지연'],
        ['도로롱 모드', '도롱이 도로롱 dororong dorongi 가속 빠르게 부드럽게'],
        ['AXOLOTL MODE', '아홀로틀 아졸로틀 axolotl 최고 성능 극한 반복'],
        ['실행 배속', '배속 속도 빨리 빠르게 느리게 슬로 모션 slow speed turbo 2배 16배'],
        ['화면 표시 속도', 'fps 프레임 화면 갱신 주사율 끊김 끊겨 버벅 버벅거림 렉 렉걸림 부드러움'],
        ['화면 선명도', '화질 해상도 렌더 품질 선명 흐림 뿌옇게 깨짐 quality resolution'],
        ['음량', '소리 사운드 음소거 음악 소리가 안나 소리가안들려 소리안들려 안들림 노래안나와 작음 큼 volume sound mute'],
        ['터치 인식', '화면 터치 가능 여부 터치스크린 touch 모바일 핸드폰'],
        ['Entry 부스트 인식', '부스트 부스터 boost 엔트리 고속 모드 인식'],
        ['TessVM 호환', '테스 테스브이엠 테스vm tessvm 호환성 스크롤 휠 scroll'],
        ['DutScript 호환 모드', '둣스크립트 둣스크 둣 dut dutscript 호환성'],
        ['미지원 블록 건너뛰기', '강행 강제 실행 지원 안됨 무시 force unsupported'],
        ['기기 인식', 'pc 컴퓨터 데스크탑 태블릿 스마트폰 핸드폰 device mobile'],
    ]);
    const normalizeSearch = (value) => value.toLocaleLowerCase().replace(/[\s·_-]+/g, '');
    let searchOpenState = null;
    const filterSettings = () => {
        const query = normalizeSearch(settingsSearch.value.trim());
        if (query && !searchOpenState) searchOpenState = settingsSections.map((section) => section.open);
        let total = 0;
        settingsSections.forEach((section, index) => {
            let matches = 0;
            const title = section.querySelector('summary strong').textContent.toLocaleLowerCase();
            for (const row of section.querySelectorAll('.ev-setting-row, .ev-setting-action, .ev-diagnostic-readout')) {
                const label = row.querySelector('.ev-setting-copy strong')?.textContent || '';
                const haystack = normalizeSearch(`${title} ${row.textContent} ${aliases.get(label) || ''}`);
                const match = !query || haystack.includes(query);
                row.hidden = !match;
                if (match) matches++;
            }
            section.hidden = Boolean(query && !matches);
            if (query && matches) section.open = true;
            if (!query && searchOpenState) section.open = searchOpenState[index];
            total += matches;
        });
        if (!query) searchOpenState = null;
        const noticeMatches = coverNotice.childElementCount > 0 && (!query || normalizeSearch(coverNotice.textContent).includes(query));
        coverNotice.hidden = !noticeMatches;
        settingsEmpty.hidden = total > 0 || noticeMatches;
    };
    settingsSearch.addEventListener('input', filterSettings);
    const clearSettingsSearch = () => {
        if (!settingsSearch.value) return;
        settingsSearch.value = '';
        filterSettings();
    };
    for (const [group, label] of [[executionSettings, '실행'], [preserveLoopYieldToggle, '반복문'], [displaySettings, '화면'], [environmentSettings, '호환성'], [advancedSettings, '고급'], [diagnosticsSettings, '진단']]) {
        const jump = el('button', '', settingsNav);
        jump.type = 'button';
        jump.textContent = label;
        jump.addEventListener('click', () => {
            clearSettingsSearch();
            const section = group.closest('.ev-settings-section');
            section.open = true;
            const target = group === preserveLoopYieldToggle ? group.closest('.ev-setting-row') : section;
            scrollSettingsTo(target);
        });
    }
    updateSettingsSummary();

    const settingsFoot = el('footer', 'ev-settings-foot', settingsBody);
    const resetSettings = el('button', 'ev-setting-reset', settingsFoot);
    resetSettings.type = 'button';
    resetSettings.textContent = '설정 초기화';
    const resetShade = el('div', 'ev-reset-shade', root);
    resetShade.hidden = true;
    resetShade.setAttribute('role', 'alertdialog');
    resetShade.setAttribute('aria-modal', 'true');
    resetShade.setAttribute('aria-label', '설정 초기화 확인');
    const resetCard = el('section', 'ev-reset-card', resetShade);
    el('h3', '', resetCard).textContent = '설정을 초기화할까요?';
    el('p', '', resetCard).textContent = '실행·화면·호환성 설정을 기본값으로 돌려요.';
    const resetActions = el('div', 'ev-reset-actions', resetCard);
    const resetCancel = el('button', '', resetActions); resetCancel.type = 'button'; resetCancel.textContent = '취소';
    const resetConfirm = el('button', '', resetActions); resetConfirm.type = 'button'; resetConfirm.textContent = '초기화';
    const closeReset = () => { transitionLayer(resetShade, false, resetCard); resetSettings.focus({preventScroll:true}); };
    resetCancel.onclick = closeReset;
    resetConfirm.onclick = () => { applyDefaultSettings(); closeReset(); };
    resetShade.addEventListener('pointerdown', event => { if(event.target === resetShade) closeReset(); });
    resetShade.addEventListener('keydown', event => {
        if(event.key === 'Escape'){ event.preventDefault(); closeReset(); }
        if(event.key === 'Tab'){ event.preventDefault(); (document.activeElement === resetCancel ? resetConfirm : resetCancel).focus({preventScroll:true}); }
    });

    el('span', '', settingsFoot).textContent = '다음 작품에도 적용돼요. 빈 곳을 드래그해 이동할 수 있어요.';

    let settingsTransitionTimer = 0;
    let settingsReturnFocus = null;
    const openSettings = (section = null, target = null) => {
        cancelSettingsWheel();
        // Render saved state explicitly; do not trust browser-restored form UI.
        syncDororongMode();
        axolotlModeToggle.checked = current.axolotlMode;
        boostToggle.checked = current.boostMode;
        forceToggle.checked = current.force === true;
        diagnosticsToggle.checked = current.diagnostics;
        preserveLoopYieldToggle.value = current.preserveLoopYield ? 'keep' : 'fast';
        tessModeSelect.value = current.tessMode;
        dutModeSelect.value = current.dutMode;
        deviceModeSelect.value = current.deviceMode;
        touchModeSelect.value = current.touchMode;
        if (settingsShade.hidden) settingsReturnFocus = document.activeElement;
        clearSettingsSearch();
        updateSettingsSummary();
        clearTimeout(settingsTransitionTimer);
        settingsShade.classList.remove('is-closing');
        settingsShade.hidden = false;
        if (section) section._evSetOpen ? section._evSetOpen(true) : section.open = true;
        else settingsBody.scrollTop = 0;
        requestAnimationFrame(() => {
            settingsShade.classList.add('is-open');
            if (target) {
                scrollSettingsTo(target, true);
                target._evHighlight?.cancel();
                if (!reducedMotion()) target._evHighlight = target.animate([
                    {backgroundColor:'rgba(67,211,174,0)',boxShadow:'0 0 0 0 rgba(67,211,174,0)',offset:0},
                    {backgroundColor:'rgba(67,211,174,.13)',boxShadow:'0 0 20px 5px rgba(67,211,174,.12)',offset:.35},
                    {backgroundColor:'rgba(67,211,174,0)',boxShadow:'0 0 28px 8px rgba(67,211,174,0)',offset:1},
                ], {duration:1200,easing:'cubic-bezier(.25,.65,.3,1)',iterations:1});
            }
        });
        settingsClose.focus({ preventScroll: true });
    };
    const closeSettings = () => {
        if (settingsShade.hidden || settingsShade.classList.contains('is-closing')) return;
        cancelSettingsWheel();
        settingsShade.classList.remove('is-open');
        settingsShade.classList.add('is-closing');
        clearTimeout(settingsTransitionTimer);
        settingsTransitionTimer = setTimeout(() => {
            settingsShade.hidden = true;
            settingsShade.classList.remove('is-closing');
        }, reducedMotion() ? 0 : 300);
        const returnTarget = settingsReturnFocus?.isConnected ? settingsReturnFocus : stageWrap;
        returnTarget.focus({ preventScroll: true });
    };
    // Notices can target execution, compatibility, or advanced controls.
    const revealEnvironment = (target) => openSettings(
        target?.closest('.ev-settings-section'), target,
    );
    settingsPanel.addEventListener('keydown', (event) => {
        if (event.key !== 'Tab' || !resetShade.hidden) return;
        const focusable = [...settingsPanel.querySelectorAll('button, input, summary, select, [tabindex="0"]')]
            .filter((node) => !node.disabled && node.getClientRects().length && !node.closest('[hidden], [inert]'));
        const first = focusable[0];
        const last = focusable.at(-1);
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    });

    [settingsCompute, settingsTurbo, preserveLoopYieldToggle].forEach((control, index) => {
        summaryValues[index].parentElement.onclick = () => revealEnvironment(control.closest('.ev-setting-row'));
    });
    summaryDororong.onclick = () => revealEnvironment(settingsDororong.closest('.ev-setting-row'));
    summaryAxolotl.onclick = () => revealEnvironment(axolotlModeToggle.closest('.ev-setting-row'));
    summaryTess.onclick = () => revealEnvironment(tessModeSelect.closest('.ev-setting-row'));
    summaryDut.onclick = () => revealEnvironment(dutModeSelect.closest('.ev-setting-row'));
 summaryBoost.onclick = () => revealEnvironment(boostToggle.closest('.ev-setting-row'));
 summaryDevice.onclick = () => revealEnvironment(deviceModeSelect.closest('.ev-setting-row'));
 summaryTouch.onclick = () => revealEnvironment(touchModeSelect.closest('.ev-setting-row'));
    coverAlert.onclick = () => revealEnvironment(coverNotice);

    let panelDrag = null;
    let suppressPanelClickUntil = 0;
    settingsBody.addEventListener('pointerdown', (event) => {
        cancelSettingsWheel();
        if (event.button !== 0 || event.pointerType === 'touch') return;
        suppressPanelClickUntil = 0;
        if (event.target.closest('input[type="range"],input[type="number"],input[type="text"],select,textarea,[role="slider"]')) return;
        panelDrag = { id: event.pointerId, y: event.clientY, scroll: settingsBody.scrollTop, moved: false };
    });
    settingsBody.addEventListener('pointermove', (event) => {
        if (!panelDrag || panelDrag.id !== event.pointerId) return;
        const delta = event.clientY - panelDrag.y;
        if (!panelDrag.moved && Math.abs(delta) < 5) return;
        panelDrag.moved = true;
        if (!settingsBody.hasPointerCapture(event.pointerId)) settingsBody.setPointerCapture(event.pointerId);
        settingsBody.classList.add('is-dragging');
        event.preventDefault();
        settingsBody.scrollTop = panelDrag.scroll - delta;
    });
    const finishPanelDrag = (event) => {
        if (!panelDrag || event.pointerId !== panelDrag.id) return;
        if (panelDrag.moved) suppressPanelClickUntil = performance.now() + 200;
        panelDrag = null;
        settingsBody.classList.remove('is-dragging');
        if (settingsBody.hasPointerCapture(event.pointerId)) settingsBody.releasePointerCapture(event.pointerId);
    };
    settingsBody.addEventListener('pointerup', finishPanelDrag);
    settingsBody.addEventListener('pointercancel', finishPanelDrag);
    settingsBody.addEventListener('lostpointercapture', finishPanelDrag);
    settingsBody.addEventListener('pointerleave', (event) => { if (panelDrag && !panelDrag.moved) finishPanelDrag(event); });
    settingsBody.addEventListener('click', (event) => {
        if (performance.now() < suppressPanelClickUntil) { event.preventDefault(); event.stopImmediatePropagation(); }
    }, true);

    function setBoostMode(value) {
        current.boostMode = value;
        paintCoverBoost();
        applyEnvironment();
        persistSettings();
        if (runtime?.program) configureEnvironmentNotices(runtime.program);
    }

    const paintCoverBoost = () => {
        boostToggle.checked = current.boostMode;
        coverBoost.setAttribute('aria-checked', current.boostMode ? 'true' : 'false');
        coverBoost.setAttribute('aria-label', `부스트 모드 ${current.boostMode ? '켜짐' : '꺼짐'}`);
    };
    paintCoverBoost();
    coverBoost.onclick = () => {
        setBoostMode(!current.boostMode);
        revealEnvironment(boostToggle.closest('.ev-setting-row'));
    };

    function configureEnvironmentNotices(program) {
        updateSettingsSummary();
        coverNotice.textContent = '';
        const notices = [];
        if (launchWarning) notices.push({kind:'unsupported',text:launchWarning,target:forceToggle.closest('.ev-setting-row')});
        if (program?.usedHostSlots?.includes(18)) {
            notices.push({
                kind: 'boost',
                text: current.boostMode
                    ? '부스터 모드 여부 블록 감지 · 현재 켜짐'
                    : '이 작품은 부스터 모드 여부를 확인합니다 · 현재 꺼짐',
                target: boostToggle.closest('.ev-setting-row'),
            });
        }
        if (program?.usedHostSlots?.includes(20)) {
            notices.push({
                kind: 'touch',
                text: `이 작품은 화면 터치 가능 여부를 확인합니다 · 현재 ${resolvedEnvironment().touchSupported ? '가능' : '불가'}`,
                target: touchModeSelect.closest('.ev-setting-row'),
            });
        }
        if (program?.usesTessVM) {
            notices.push({
                kind: 'tess',
                text: current.tessMode === 'off'
                    ? 'TessVM 전용 환경 감지 · 현재 호환 환경은 해제되어 있어요'
                    : `TessVM 전용 환경 감지 · ${current.tessMode === 'auto' ? '호환 환경을 자동 적용했어요' : '호환 환경 적용 중'}`,
                target: tessModeSelect.closest('.ev-setting-row'),
            });
        }
        if (program?.usesDutScript || program?.hasDutCapabilityProbe || program?.dutStartupImageProbes?.length) {
            const reason = [program.usesDutScript || program.hasDutCapabilityProbe ? 'HEX 반환 형식' : '', program.dutStartupImageProbes?.length ? '초기 이미지 접촉' : ''].filter(Boolean).join('·');
            notices.push({
                kind: 'dut',
                text: isDutEnvironmentActive()
                    ? `DutScript ${reason} 환경 판별 코드 감지 · ${current.dutMode === 'auto' ? '호환 환경을 자동 적용했어요' : '호환 환경 적용 중'}`
                    : `DutScript ${reason} 환경 판별 코드를 감지했어요 · 현재 호환 환경은 해제되어 있어요`,
                target: dutModeSelect.closest('.ev-setting-row'),
            });
        }
        // A broken image plus ordinary collision logic is not proof of a
        // specific runtime. Surface the candidate without changing its mode.
        const failedImages = new Set(runtime?.assetReport?.missing || []);
        const currentImageFailure = program?.usesTouching && (program.objects || []).some(object =>
            (object.pictures || []).some(picture => failedImages.has(picture.src)));
        if (!program?.usesDutScript && !program?.hasDutCapabilityProbe && !program?.dutStartupImageProbes?.length && currentImageFailure) {
            notices.push({kind:'image-contact',
                text:'이미지 로드 실패가 접촉 판정에 영향을 줄 수 있어요. DutScript용 작품이라면 호환 환경을 확인해 주세요.',
                target:dutModeSelect.closest('.ev-setting-row')});
        }
        for (const notice of notices) {
            const row = el('div', `ev-cover-notice is-${notice.kind}`, coverNotice);
            row.style.setProperty('--ev-notice-delay', `${Math.min(5, coverNotice.children.length - 1) * 35}ms`);
            el('span', '', row).textContent = notice.text;
            const button = el('button', '', row);
            button.type = 'button';
            button.textContent = '설정하기';
            button.onclick = () => revealEnvironment(notice.target);
        }
        coverNotice.hidden = notices.length === 0;
        coverAlert.innerHTML = `${ICON.settings}<span>이 작품의 설정 알림 ${notices.length}개</span><span aria-hidden="true">보기</span>`;
        transitionLayer(coverAlert, notices.length > 0);
    }
    settingsButton.onclick = () => {
        if (!settingsShade.hidden && !settingsShade.classList.contains('is-closing')) closeSettings();
        else openSettings();
    };
    coverSettings.onclick = () => { if (booted) openSettings(); };
    settingsClose.onclick = closeSettings;
    settingsShade.addEventListener('pointerdown', (event) => {
        if (event.target === settingsShade) closeSettings();
    });
    settingsPanel.addEventListener('pointerdown', (event) => event.stopPropagation());
    root.addEventListener('pointerdown', (event) => {
        for (const button of root.querySelectorAll('.ev-setting-select[aria-expanded="true"]')) {
            const menu = document.getElementById(button.getAttribute('aria-controls'));
            if (!button.closest('.ev-setting-picker')?.contains(event.target) && !menu?.contains(event.target)) button.click();
        }
    }, true);
    fullSettingsButton.onclick = () => fullButton.click();
    resetSettings.onclick = () => { transitionLayer(resetShade, true, resetCard); resetCancel.focus({preventScroll:true}); };
    const applyDefaultSettings = () => {
        current.computeSetting = 1;
        current.computeLevel = 1;
        current.force = false;
        current.turbo = 1;
        current.renderMode = 'auto';
        current.renderQuality = 'auto';
        current.deviceMode = 'auto';
        current.touchMode = 'auto';
        current.boostMode = false;
        current.tessMode = 'auto';
        current.dutMode = 'auto';
        current.dororongMode = false;
        current.axolotlMode = false;
        axolotlModeToggle.checked = false;
        runtime?.setAxolotlMode(false);
        current.diagnostics = false;
        current.volume = 100;
        settingsCompute.value = '1';
        settingsTurbo.value = '1';
        renderModeSelect.value = 'auto';
        renderQualitySelect.value = 'auto';
        applyAppearance({ themeMode: 'light', themePalette: 'fog' });
        persistSettings({ themeMode: 'light', themePalette: 'fog' });
        deviceModeSelect.value = 'auto';
        touchModeSelect.value = 'auto';
        diagnosticsToggle.checked = false;
        volumeSetting.value = '100';
        volumeSetting.previousElementSibling.textContent = '100%';
        volumeInput.value = '100'; paintVolumeValue();
        volumeIcon.innerHTML = ICON.sound;
        boostToggle.checked = false;
        paintCoverBoost();
        forceToggle.checked = false;
        tessModeSelect.value = 'auto';
        dutModeSelect.value = 'auto';
        syncDororongMode();
        root.classList.remove('show-diagnostics');
        runtime?.setComputeLevel(current.computeLevel);
        runtime?.setTurbo(1);
        runtime?.setVolume?.(100);
        applyEnvironment();
        runtime?.setTessCompatibility('auto');
        applyDutEnvironment();
        applyRenderMode();
        applyRenderQuality();
        computeSelect?.select(current.computeLevel);
        speedSelect?.select(1);
        coverCompute?.select(current.computeLevel);
        coverTurbo?.select(1);
        if (runtime?.program) configureEnvironmentNotices(runtime.program);
        persistSettings();
        current.preserveLoopYield = true;
        preserveLoopYieldToggle.value = 'keep';
        current.axolotlMode = false; axolotlModeToggle.checked = false;
        runtime?.setAxolotlMode(false);
        runtime?.setPreserveLoopYield?.(true);
        updateSettingsSummary();
        persistSettings();
    };
    root.classList.toggle('show-diagnostics', current.diagnostics);

    const showError = (text) => {
        errorBox.textContent = text;
        errorBox.hidden = false;
    };

    // ── HUD ──────────────────────────────────────────────────────────────

    function paintTexts() {
        const vm = runtime?.vm;
        // Keep DOM text in the same completed frame as the sprite canvas.
        if (!vm || vm.tickInProgress) return;
        textLayer.style.opacity = runtime?.textures?.getText ? '0' : '';
        const order = vm.entityDrawOrder ? [...vm.entityDrawOrder()] : [...vm.drawOrder()];
        const z = new Map(order.map((index, rank) => [index, rank + 1]));
        const rows = [];
        const stageRef = runtime?.stageToCss ? runtime.stageToCss(0, 0) : null;
        const displayScale = stageRef?.scale || Math.max(0.25, stageWrap.clientWidth / 480);
        for (let entity = 0; entity < vm.entityCapacity; entity += 1) {
            const objectIndex = vm.entObject[entity];
            const object = vm.objects[objectIndex];
            if (objectIndex < 0 || (vm._onCurrentScene && !vm._onCurrentScene(objectIndex))) continue;
            if (!vm.entAlive[entity] || !vm.entVisible[entity]) continue;
            const text = String(vm.entTexts?.[entity] || vm.texts[objectIndex]
                || object.start?.text || '').slice(0, 1_048_576);
            if (object?.objectType !== 'textBox') continue;
            if (!text || !text.replace(/[\u200B-\u200D\uFEFF\s]/g, '')) continue;
            const style = vm.entTextStyles?.[entity] || vm.textStyles[objectIndex] || {};
            const font = style.font || object.start?.font || '';
            let fontSize = Number(style.fontSize || object.start?.fontSize) || 0;
            if (!fontSize) {
                const match = font.match(/(\d+(?:\.\d+)?)px/i);
                fontSize = match ? parseFloat(match[1]) : 14;
            }
            const fontFamily = font.replace(/.*?(\d+(?:\.\d+)?)px\s*/i, '').trim() || 'sans-serif';
            const isBold = /bold/i.test(font);
            const isItalic = /italic/i.test(font);
            const targetFontSize = Math.max(1, Math.round(fontSize * displayScale));
            const scaledFont = `${isItalic ? 'italic ' : ''}${isBold ? 'bold ' : ''}${targetFontSize}px ${fontFamily}`;

            rows.push([entity, text, vm.entX[entity], vm.entY[entity], z.get(vm.entityDrawOrder ? entity : objectIndex) || 10,
                style.color || object.start?.color || '#000000',
                style.background || object.start?.background || 'transparent',
                scaledFont,
                Math.abs(vm.entW[entity] || object.start?.width || 100),
                Math.abs(vm.entH[entity] || object.start?.height || 40),
                object.start?.textAlign || 0,
                vm.entRot[entity] || 0,
                !!object.start?.lineBreak,
                !!object.start?.underline,
                !!object.start?.strike,
                vm.entScaleX[entity] ?? 1,
                vm.entScaleY[entity] ?? 1]);
        }
        const live = new Set();
        for (const row of rows) {
            const entity = row[0];
            live.add(entity);
            let node = textNodes.get(entity);
            if (!node) {
                node = el('div', 'ev-text-object', textLayer);
                node._cache = {};
                textNodes.set(entity, node);
            }
            if (node.style.display !== 'block') node.style.display = 'block';
            if (node._cache.text !== row[1]) {
                node.textContent = row[1];
                node._cache.text = row[1];
            }
            const lineBreak = row[12];
            const align = row[10]; // Entry: 0=center, 1=left, 2=right
            const x = row[2];
            const y = row[3];
            let left, top;
            if (runtime?.stageToCss) {
                const pos = runtime.stageToCss(x, y);
                left = `${pos.x}px`;
                top = `${pos.y}px`;
            } else {
                left = `${((x + 240) / 480) * 100}%`;
                top = `${((135 - y) / 270) * 100}%`;
            }
            const zIndex = String(row[4]);
            const color = row[5];
            const background = row[6];
            const font = row[7];
            const rot = row[11];
            const sx = row[15];
            const sy = row[16];

            const width = lineBreak ? `${Math.max(1, row[8] * displayScale)}px` : 'max-content';
            const height = lineBreak ? `${Math.max(1, row[9] * displayScale)}px` : 'auto';
            const whiteSpace = lineBreak ? 'pre-wrap' : 'pre';
            const overflowWrap = lineBreak ? 'anywhere' : 'normal';
            const overflow = lineBreak ? 'hidden' : 'visible';
            const textAlign = align === 2 ? 'right' : align === 1 ? 'left' : 'center';
            const anchorX = -50;
            const originX = 'center';
            const transform = `translate(${anchorX}%, -50%) rotate(${-rot}deg) scale(${sx}, ${sy})`;
            const transformOrigin = `${originX} center`;
            const textDecoration = `${row[13] ? 'underline ' : ''}${row[14] ? 'line-through' : ''}`.trim() || 'none';

            const c = node._cache;
            if (c.left !== left) { node.style.left = left; c.left = left; }
            if (c.top !== top) { node.style.top = top; c.top = top; }
            if (c.zIndex !== zIndex) { node.style.zIndex = zIndex; c.zIndex = zIndex; }
            if (c.color !== color) { node.style.color = color; c.color = color; }
            if (c.background !== background) { node.style.background = background; c.background = background; }
            if (c.font !== font) { node.style.font = font; c.font = font; }
            if (c.width !== width) { node.style.width = width; c.width = width; }
            if (c.height !== height) { node.style.height = height; c.height = height; }
            if (c.whiteSpace !== whiteSpace) { node.style.whiteSpace = whiteSpace; c.whiteSpace = whiteSpace; }
            if (c.overflowWrap !== overflowWrap) { node.style.overflowWrap = overflowWrap; c.overflowWrap = overflowWrap; }
            if (c.overflow !== overflow) { node.style.overflow = overflow; c.overflow = overflow; }
            if (c.textAlign !== textAlign) { node.style.textAlign = textAlign; c.textAlign = textAlign; }
            if (c.transform !== transform) { node.style.transform = transform; c.transform = transform; }
            if (c.transformOrigin !== transformOrigin) { node.style.transformOrigin = transformOrigin; c.transformOrigin = transformOrigin; }
            if (c.textDecoration !== textDecoration) { node.style.textDecoration = textDecoration; c.textDecoration = textDecoration; }
        }
        for (const [entity, node] of textNodes) {
            if (live.has(entity)) continue;
            if (node.style.display !== 'none') node.style.display = 'none';
        }
    }

    function paintBubbles() {
        const vm = runtime?.vm;
        if (!vm) return;
        const order = [...vm.drawOrder()];
        const z = new Map(order.map((objectIndex, index) => [objectIndex, index + 1]));
        const live = new Set();
        for (let entity = 0; entity < vm.entityCapacity; entity += 1) {
            const dialog = vm.dialogs[entity];
            const objectIndex = vm.entObject[entity];
            if (!dialog || !vm.entAlive[entity] || !vm.entVisible[entity]) continue;
            live.add(entity);
            let node = bubbleNodes.get(entity);
            if (!node) {
                node = el('div', 'ev-bubble', bubbleLayer);
                node._cache = {};
                bubbleNodes.set(entity, node);
            }
            if (node.style.display !== 'block') node.style.display = 'block';
            node.classList.toggle('is-think', dialog.type === 'think');
            if (node._cache.text !== dialog.text) {
                node.textContent = dialog.text;
                node._cache.text = dialog.text;
            }
            const sx = Math.max(3, Math.min(97, ((vm.entX[entity] + 240) / 480) * 100));
            const topY = vm.entY[entity]
                + Math.abs(vm.entH[entity] * vm.entScaleY[entity]) / 2 + 10;
            const sy = Math.max(5, Math.min(95, ((135 - topY) / 270) * 100));
            const left = `${sx}%`;
            const top = `${sy}%`;
            const zIndex = String((z.get(objectIndex) || 10) * 2);
            if (node._cache.left !== left) { node.style.left = left; node._cache.left = left; }
            if (node._cache.top !== top) { node.style.top = top; node._cache.top = top; }
            if (node._cache.zIndex !== zIndex) { node.style.zIndex = zIndex; node._cache.zIndex = zIndex; }
        }
        for (const [entity, node] of bubbleNodes) {
            if (live.has(entity)) continue;
            if (node.style.display !== 'none') node.style.display = 'none';
        }
    }

    function paintOverlays() {
        if (runtime?.vm?.sceneReadyForPresentation?.() === false) return;
        fileAsk.sync();
        paintTexts();
        paintBubbles();
        paintVariableMonitors();
        paintTableMonitors();
    }

    const fileAsk = mountFileAsk({
        layer: askLayer, card: askCard, question: askQuestion, input: askInput, row: askRow,
        submit: askCard.querySelector('.ev-ask-submit'), getRuntime: () => runtime,
        onSubmit: (text, attachment) => {
            runtime.answer(text, attachment);
            if (askLayer.hidden) stageWrap.focus({ preventScroll: true });
            runtime.requestInputFrame();
        },
    });
    function showAsk(question) { fileAsk.show(question); }

    function formatVariableDisplay(val) {
        if (val === undefined || val === null) return '';
        if (typeof val === 'number') {
            if (!Number.isFinite(val)) return String(val);
            if (Number.isInteger(val)) return String(val);
            return String(Math.round((val + Number.EPSILON) * 1000) / 1000);
        }
        if (typeof val === 'string' && /^-?\d+\.\d{4,}$/.test(val.trim())) {
            const num = Number(val);
            if (Number.isFinite(num)) {
                return String(Math.round((num + Number.EPSILON) * 1000) / 1000);
            }
        }
        return String(val);
    }

    function monitorValue(def, listRows = null) {
        if (!runtime?.vm) return '';
        if (def.variableType === 'list') {
            const list = runtime.vm.getList(def.id) ?? runtime.vm.getList(def.name) ?? [];
            const shown = [];
            let length = 0;
            for (let i = 0; i < list.length && i < 1000 && length < 32768; i += 1) {
                const value = formatVariableDisplay(list[i]);
                shown.push(`${i + 1}: ${value.slice(0, 512)}`);
                length += value.length + 8;
            }
            if (shown.length < list.length) shown.push(`… 외 ${list.length - shown.length}개`);
            if (listRows) listRows.push(...shown);
            return shown.join('\n');
        }
        const value = runtime.vm.getVariable(def.id) ?? runtime.vm.getVariable(def.name);
        return formatVariableDisplay(value);
    }

    function buildVariableMonitors(variables) {
        variableLayer.textContent = '';
        variableMonitors = [];
        for (const source of variables || []) {
            if (!source) continue;
            const def = {
                id: String(source.id ?? ''),
                name: String(source.name ?? source.id ?? ''),
                variableType: source.variableType === 'list'
                    ? 'list' : source.variableType === 'slide' ? 'slide' : 'variable',
            };
            const monitor = el('div', 'ev-variable', variableLayer);
            const isList = def.variableType === 'list';
            monitor.classList.toggle('is-list', isList);
            monitor.hidden = source.visible !== true;
            monitor.dataset.variableId = def.id;
            monitor.style.left = `${Math.max(0, Math.min(100, ((Number(source.x) || 0) + 240) / 4.8))}%`;
            monitor.style.top = `${Math.max(0, Math.min(100, ((Number(source.y) || 0) + 135) / 2.7))}%`;
            if (isList) {
                monitor.style.transform = 'none';
                if (source.width) monitor.style.width = `${(Number(source.width) / 4.8).toFixed(2)}%`;
                if (source.height) monitor.style.height = `${(Number(source.height) / 2.7).toFixed(2)}%`;
            }
            el('span', 'ev-variable-name', monitor).textContent = def.name;
            const valueNode = el('span', 'ev-variable-value', monitor);
            let slider = null;
            if (def.variableType === 'slide') {
                monitor.classList.add('is-slider');
                slider = el('input', 'ev-variable-slider', monitor);
                slider.type = 'range';
                slider.min = String(Number.isFinite(Number(source.minValue)) ? source.minValue : 0);
                slider.max = String(Number.isFinite(Number(source.maxValue)) ? source.maxValue : 100);
                slider.step = 'any';
                slider.value = String(source.value ?? slider.min);
                slider.addEventListener('input', () => {
                    runtime?.vm?.setVariable(def.id || def.name, Number(slider.value));
                    runtime?.requestInputFrame();
                });
            }
            variableMonitors.push({ def, monitor, valueNode, slider, last: null });
        }
    }

    function buildTableMonitors(tables) {
        tableMonitors = [];
        for (const [index, source] of (tables || []).entries()) {
            if (!source) continue;
            const monitor = el('div', 'ev-variable is-list is-table', variableLayer);
            monitor.hidden = true;
            monitor.style.left = '8%';
            monitor.style.top = `${12 + (index % 3) * 8}%`;
            el('span', 'ev-variable-name', monitor).textContent = String(source.name || source.id || '테이블');
            const valueNode = el('span', 'ev-variable-value', monitor);
            tableMonitors.push({ index, monitor, valueNode, last: null });
        }
    }

    function paintTableMonitors() {
        for (const item of tableMonitors) {
            const mode = runtime?.vm?.tableVisible?.[item.index] || 0;
            item.monitor.hidden = !mode;
            if (!mode) continue;
            const table = runtime.vm.tables[item.index];
            if (!table) continue;
            const lines = [table.fields.join(' | ')];
            for (let i = 0; i < table.rows.length && i < 20; i += 1) {
                lines.push(table.rows[i].slice(0, 12).join(' | '));
            }
            if (table.rows.length > 20) lines.push(`… 외 ${table.rows.length - 20}행`);
            const value = lines.join('\n');
            if (value !== item.last) { item.last = value; item.valueNode.textContent = value; }
            item.monitor.classList.toggle('is-chart', mode === 2);
        }
    }

    function paintVariableMonitors() {
        for (const item of variableMonitors) {
            item.monitor.hidden = !runtime?.vm?.isMonitorVisible(
                item.def.id || item.def.name, item.def.variableType === 'list');
            // Hidden model/geometry lists can contain thousands of strings.
            // Format their value only when the project actually shows them.
            if (item.monitor.hidden) continue;
            const listRows = item.def.variableType === 'list' ? [] : null;
            const value = monitorValue(item.def, listRows);
            if (value === item.last && (!listRows || item.listRowNodes?.length === listRows.length)) continue;
            item.last = value;
            if (item.def.variableType === 'list') {
                const previous = item.listRowNodes || [];
                const rows = listRows.map((text, i) => {
                    const row = previous[i] || document.createElement('span');
                    if (!previous[i]) row.className = 'ev-list-row';
                    if (row.textContent !== text) row.textContent = text;
                    return row;
                });
                item.listRowNodes = rows;
                if (previous.length !== rows.length) item.valueNode.replaceChildren(...rows);
            } else item.valueNode.textContent = value;
            if (item.slider && document.activeElement !== item.slider) {
                const rawVal = runtime.vm.getVariable(item.def.id) ?? runtime.vm.getVariable(item.def.name);
                if (rawVal !== undefined) item.slider.value = String(rawVal);
            }
        }
    }

    function refreshInputView() {
        // Input-driven VM frames may run between (or instead of) throttled rAF
        // callbacks. Keep coordinate/debug monitors in step with the real
        // pointer event rather than waiting for the 0.5 s metrics sample.
        paintOverlays();
    }

    function onFrame(m) {
        if (!reportedFirstFrame) { reportedFirstFrame = true; recordDiagnostic('frame-delivered'); }
        fpsPill.textContent = `화면 ${Math.round(m.fps)} fps · 로직 ${Math.round(m.tickHz)} tps`;
        // 실제 rAF 제출값과 VM tick을 그대로 표시한다. 임의 보정 FPS는 쓰지 않는다.
        fpsPill.classList.toggle('is-bad', m.overruns > 0);
        lastStats = {
            fps: Math.round(m.fps),
            rafHz: Math.round(m.rafHz),
            tickHz: Math.round(m.tickHz),
            frameMs: Number(m.frameMs.toFixed(1)),
            logicMs: Number(m.logicMs.toFixed(1)),
            renderMs: Number(m.renderMs.toFixed(1)),
            contentUpdateHz: Math.round(m.contentUpdateHz || 0),
            completedTickHz: Math.round(m.completedTickHz || m.tickHz || 0),
            renderScale: Number(m.renderScale || 1),
            backingWidth: Number(m.backingWidth || 0),
            backingHeight: Number(m.backingHeight || 0),
            triangles: m.triangles,
            drawCalls: m.drawCalls,
            overruns: m.overruns,
            tier: lastStats?.tier ?? 0,
            name: lastStats?.name ?? '',
            steps: lastStats?.steps ?? 0,
            running: Boolean(runtime?.running),
            computeLevel: runtime?.computeLevel ?? current.computeLevel,
            speed: runtime?.turbo ?? current.turbo,
            budgetUsage: runtime?.stepBudget ? Math.min(1, m.stepsPerTick / runtime.stepBudget) : 0,
        };
        if (diagNodes.fps) diagNodes.fps.textContent = `${Math.round(m.fps)} fps`;
        if (diagNodes.content) diagNodes.content.textContent = `${Math.round(m.contentUpdateHz || 0)} fps`;
        if (diagNodes.tick) diagNodes.tick.textContent = `${Math.round(m.tickHz)} tps`;
        if (diagNodes.frame) diagNodes.frame.textContent = `${m.frameMs.toFixed(1)} ms`;
        if (diagNodes.tier) {
            const level = Math.max(1, Math.min(5, recommendedComputeLevel(runtime?.analysis || {tier: lastStats.tier || 1})));
            diagNodes.tier.innerHTML = `${level}/5<span class="ev-step-scale" aria-hidden="true">${Array.from({length:5}, (_, i) => `<i${i < level ? ' class="is-filled"' : ''}></i>`).join('')}</span>`;
        }
        if (diagNodes.faces) diagNodes.faces.textContent = fmtInt(m.triangles || 0);
        if (diagNodes.resolution) diagNodes.resolution.textContent = `${m.backingWidth || 0}×${m.backingHeight || 0} · ${Math.round((m.renderScale || 1) * 100)}%`;
        const overruns = Math.max(0, Number(m.overruns) || 0);
        const newOverruns = Math.max(0, overruns - previousPressureOverruns);
        previousPressureOverruns = overruns;
        const displayHz = Number(m.presentationFps ?? m.fps);
        const rafHz = Number(m.rafHz ?? displayHz);
        const targetHz = Math.min(60, runtime?.renderHz > 0 ? runtime.renderHz : 60);
        const visiblyBehind = Number.isFinite(displayHz) && Number.isFinite(rafHz)
            && Math.min(displayHz, rafHz) < targetHz * .8;
        const busy = newOverruns > 0 || (Number(m.logicMs) || 0) > Math.max(12, (runtime?.frameWorkMs || 12) * .9);
        const computePressure = runtime?.running && visiblyBehind && busy;
        autoOverloadSamples = computePressure ? autoOverloadSamples + 1 : 0;
        autoSevereSamples = computePressure ? 0 : autoSevereSamples + 1;
        if(autoOverloadSamples >= 4) pressureWarning.hidden = false;
        if(autoSevereSamples >= 6 || !runtime?.running) pressureWarning.hidden = true;
        paintOverlays();
    }

    // ── 실행 제어 ────────────────────────────────────────────────────────

    function setRunning(on) {
        if (!on) resetPressureWarning();
        const nextPauseTitle = stopped ? '정지됨' : '일시정지됨';
        const replay = !on && !pauseOverlay.hidden && pauseTitle.textContent !== nextPauseTitle;
        const label = on ? '일시정지' : stopped ? '다시하기' : cover.hidden ? '이어하기' : '시작하기';
        playButton.innerHTML = `${on ? ICON.pause : ICON.play}<span>${label}</span>`;
        playButton.title = label; playButton.setAttribute('aria-label',label);
        root.classList.toggle('is-running',on);
        if (!on) {
            pauseTitle.textContent = nextPauseTitle;
            pauseCard.setAttribute('aria-label', `${nextPauseTitle}. 이어하기`);
        }
        transitionLayer(pauseOverlay,!on&&cover.hidden,pauseCard,true,replay);
    }
    function startWork(restart = false) {
        if (!runtime || !booted || updateBlocked) return;
        updateNoticeDismissed = true;
        updateNotice?.dismiss?.();
        reportedFirstFrame = false;
        recordDiagnostic('start-request');
        // 반드시 클릭/키 입력의 활성화가 살아 있는 동안 호출해야 한다.
        runtime.unlockAudio?.();
        if (stopped) {
            if (restart) runtime.restart();
            stopped = false;
            root.classList.remove('is-stopped');
            stopButton.innerHTML = `${ICON.stop}<span>정지하기</span>`;
            stopButton.title = '정지하기';
            stopButton.setAttribute('aria-label', '정지하기');
        }
        resetPressureWarning();
        root.classList.remove('is-idle');
        stopButton.disabled = false;
        transitionLayer(cover, false, coverCard);
        transitionLayer(pauseOverlay, false, pauseCard, true);
        if (fpsPill.textContent === '—') {
            fpsPill.textContent = '화면 60 fps · 로직 60 tps';
        }
        runtime.start();
        recordDiagnostic('start-scheduled');
        setRunning(true);
        stageWrap.focus({ preventScroll: true });
    }

    playButton.onclick = () => {
        if (!runtime || !booted) return;
        if (runtime.running) {
            runtime.pause();
            setRunning(false);
        } else {
            startWork(stopped);
        }
    };

    stopButton.onclick = () => {
        if (!runtime || !booted) return;
        if (stopped) {
            startWork();
            return;
        }
        runtime.pause();
        stopped = true;
        root.classList.add('is-stopped');
        setRunning(false);
        stopButton.innerHTML = `${ICON.undo}<span>정지 취소</span>`;
        stopButton.title = '정지 취소';
        stopButton.setAttribute('aria-label', '정지 취소');
    };

    goButton.addEventListener('pointerup', (event) => {
        event.preventDefault();
        event.stopPropagation();
        startWork();
    });
    goButton.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        startWork();
    });

    originButton.onclick = () => {
        if (disposed || originButton.disabled) return;
        originButton.disabled = true;
        coverOrigin.disabled = true;
        try { runtime?.pause(); } catch (error) { console.warn('[Dorongi] pause before switch:',error); }
        onFallback('이 작품은 엔트리 원본으로 실행합니다', { userRequested: true });
    };

    function onFullscreen() {
        const full = document.fullscreenElement === root;
        fullButton.innerHTML = full ? ICON.exitFull : ICON.full;
        fullButton.title = full ? '전체화면 끄기' : '전체화면';
        fullButton.setAttribute('aria-label', fullButton.title);
        root.classList.toggle('is-full', full);
        // 전체화면에서는 조작 바가 사라진다 — 버튼에 있던 포커스도 같이 사라지므로
        // 키가 아무 것의 것도 아니게 된다. 무대가 다시 가져간다.
        if (full) stageWrap.focus({ preventScroll: true });
        runtime?.renderStaticFrame();
        runtime?.requestInputFrame();
    }
    document.addEventListener('fullscreenchange', onFullscreen);

    fullButton.onclick = () => {
        if (document.fullscreenElement === root) void document.exitFullscreen();
        else void root.requestFullscreen().catch(() => showError('전체화면으로 바꾸지 못했습니다'));
    };

 let volumeDragging = false;
 let volumeValueTimer = 0;
 const paintVolumeValue = () => {
 const value = Math.max(0, Math.min(100, Number(volumeInput.value) || 0));
 volumeInput.style.setProperty('--ev-volume', `${value}%`);
 volumeValue.value = `${value}%`;
 // A 13px thumb crosses 59px of the 72px range track.
 volumeValue.style.left = `${6.5 + (value / 100) * 59}px`;
 };
 const showVolumeValue = () => {
 clearTimeout(volumeValueTimer);
 paintVolumeValue();
 volumeSlider.classList.add('is-adjusting');
 };
 const hideVolumeValue = (delay = 0) => {
 clearTimeout(volumeValueTimer);
 volumeValueTimer = window.setTimeout(() => {
 volumeSlider.classList.remove('is-adjusting');
 }, delay);
 };

 volumeInput.value = String(current.volume);
 paintVolumeValue();
 volumeIcon.innerHTML = current.volume === 0 ? ICON.muted : ICON.sound;
    volumeInput.oninput = () => {
        current.volume = Math.max(0, Math.min(100, Number(volumeInput.value) || 0));
        volumeIcon.innerHTML = current.volume === 0 ? ICON.muted : ICON.sound;
        volumeSetting.value = String(current.volume);
        volumeSetting.previousElementSibling.textContent = `${current.volume}%`;
        runtime?.setVolume?.(current.volume);
        persistSettings();
 showVolumeValue();
 if (!volumeDragging) hideVolumeValue(320);
    };
 volumeInput.addEventListener('pointerdown', () => {
 volumeDragging = true;
 showVolumeValue();
 });
 const finishVolumeDrag = () => {
 if (!volumeDragging) return;
 volumeDragging = false;
 hideVolumeValue();
 };
 volumeInput.addEventListener('pointerup', finishVolumeDrag);
 volumeInput.addEventListener('pointercancel', finishVolumeDrag);
 volumeInput.addEventListener('keydown', (event) => {
 if (['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp', 'Home', 'End', 'PageDown', 'PageUp'].includes(event.key)) {
 showVolumeValue();
 }
 });
 volumeInput.addEventListener('keyup', () => hideVolumeValue(120));
 volumeInput.addEventListener('blur', () => {
 volumeDragging = false;
 hideVolumeValue();
 });
let volumeAnimation = null, volumeGeneration = 0;
const setVolumeOpen = (visible) => {
        const ticket = ++volumeGeneration;
        volumeAnimation?.cancel();
        volumePopover.dataset.popupState = visible ? 'open' : 'closing';
        volumePopover.hidden = false;
        volumeAnimation = volumePopover.animate([
            {opacity:visible ? 0 : 1,transform:visible ? 'translateY(5px)' : 'translateY(0)'},
            {opacity:visible ? 1 : 0,transform:visible ? 'translateY(0)' : 'translateY(5px)'},
        ], {duration:160,easing:'cubic-bezier(.4,0,.2,1)',fill:'both'});
        volumeAnimation.finished.then(()=>{if(ticket === volumeGeneration){volumePopover.hidden = !visible;volumeAnimation.cancel();}}).catch(()=>{});
        if (visible) volumeInput.focus({preventScroll:true});
    };
volumeIcon.onclick = (event) => {
        event.stopPropagation();
        setVolumeOpen(volumePopover.hidden || volumePopover.dataset.popupState === 'closing');
    };
    volumePopover.addEventListener('pointerdown', (event) => event.stopPropagation());
    root.addEventListener('pointerdown', (event) => {
        if (!volumeControl.contains(event.target) && !volumePopover.hidden && volumePopover.dataset.popupState !== 'closing') setVolumeOpen(false);
    }, true);

    // ── 입력 ─────────────────────────────────────────────────────────────
    // 런타임은 DOM을 건드리지 않는다(헤드리스에서도 돌아야 한다) — 이벤트 등록은
    // 전부 여기 있다. 대시보드(`public/eniwanvm/dashboard.js`)와 같은 배선이다.

    /**
     * 작품이 상대 마우스를 쓰는지 **컴파일 결과로** 판정한다. 작품 이름이나 사용자
     * 질문으로 추측하지 않는다 — 2D 작품에서 클릭이 포인터를 잠그면 커서가 사라져
     * 아무것도 못 하게 된다.
     */
    const wantsPointerLock = () => Boolean(runtime?.program?.usesRelativeMouse);
    const keyboardToast = mountKeyboardToast(root, {
        isActive: event => !disposed && canShowNumpadNotice(root, event, Boolean(booted && runtime?.running)),
    });

    stageWrap.addEventListener('pointermove', (e) => {
        if (!runtime) return;
        if (runtime.input.locked) {
            // 락 중에는 clientX/Y가 멈춰 있다 — 움직임은 movementX/Y에만 있다.
            runtime.pushMouseDelta(e.movementX || 0, e.movementY || 0);
            runtime.requestInputFrame(360, 'pointermove');
            return;
        }
        runtime.setPointerPosition(e.clientX, e.clientY);
        runtime.requestInputFrame(360, 'pointermove');
    });

    let activeStagePointerId = null;
    stageWrap.addEventListener('pointerdown', (e) => {
        if (!runtime?.running || !booted || e.button !== 0 || e.isPrimary === false) return;
        // 시작 표지·설정·질문 UI·일시정지 오버레이도 무대 안에 있지만 게임 입력은 아니다.
        // 여기서 pointer capture를 잡으면 오버레이 버튼이나 빈 공간의 클릭이 무대로 잡혀 동작하지 않는다.
        if (e.target instanceof Element && e.target.closest('.ev-cover, .ev-dock, .ev-ask, .ev-pause-overlay, .ev-settings-shade, .ev-variables')) return;
        // Touch capture does not by itself cancel the browser's native pan.
        if (e.pointerType === 'touch' && e.cancelable) e.preventDefault();
        const p = runtime.setPointerPosition(e.clientX, e.clientY);
        activeStagePointerId = e.pointerId;
        runtime.setPointerDown(true);
        // 빠르게 드래그해 무대 바깥으로 나가더라도 pointermove를 계속 받는다.
        // 캡처하지 않으면 마지막 좌표가 멈춰 작품 쪽에서는 원점/이전 위치로
        // 되돌아간 것처럼 보인다.
        try { stageWrap.setPointerCapture(e.pointerId); } catch { /* 지원하지 않는 호스트 */ }
        stageWrap.focus({ preventScroll: true });
        // 포인터 락은 사용자 제스처 안에서만 허용된다 — 여기가 유일한 자리다.
        if (wantsPointerLock() && !runtime.isPointerLocked()) runtime.requestPointerLock();
        // 폴링(`is_clicked`)만 쓰는 작품도, hat 블록을 쓰는 작품도 있다 — 둘 다 준다.
        runtime.wake('mouse_clicked');
        // `when_object_click`은 **눌린 오브젝트에게만** 간다(`clickAt`). 번호 없이
        // 깨우면 작품의 모든 오브젝트의 클릭 블록이 한꺼번에 터진다.
        runtime.clickAt(p.x, p.y);
        runtime.requestInputFrame();
        refreshInputView();
    });

    const onPointerUp = (e) => {
        if (e && activeStagePointerId !== null && e.pointerId !== activeStagePointerId) return;
        if (!runtime?.input.mouseDown) return;
        if (e && Number.isFinite(e.clientX) && Number.isFinite(e.clientY)) {
            runtime.setPointerPosition(e.clientX, e.clientY);
        }
        runtime.setPointerDown(false);
        runtime.wake('mouse_click_cancled');
        runtime.releaseObjectClick();
        runtime.requestInputFrame();
        refreshInputView();
        activeStagePointerId = null;
        try {
            if (e && stageWrap.hasPointerCapture(e.pointerId)) stageWrap.releasePointerCapture(e.pointerId);
        } catch { /* 이미 해제된 포인터 */ }
    };
    // 무대 밖에서 손을 떼도 눌린 상태로 남지 않게 window에서 받는다.
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    stageWrap.addEventListener('lostpointercapture', onPointerUp);

    canvas.addEventListener('wheel', (e) => {
        if (e.ctrlKey || e.metaKey || !runtime?.vm) return;
        const tessScroll = runtime.pushWheel(e.deltaY, e.deltaX, e.deltaMode);
        runtime.requestInputFrame();
        refreshInputView();
        // 락 중이면 페이지가 스크롤되면 안 된다.
        if (runtime.input.locked || tessScroll) e.preventDefault();
    }, { passive: false });

    // 붙여넣기를 작품에 넘긴다 — `ev_clipboard`를 쓰는 작품에만 들어간다
    // (`pasteText`가 판정한다). 페이지의 다른 입력란은 그대로 둔다.
    const onPaste = (e) => {
        if (!runtime) return;
        const text = e.clipboardData ? e.clipboardData.getData('text/plain') : '';
        runtime.pasteText(text);
    };
    document.addEventListener('paste', onPaste);

    const onLockChange = () => {
        if (!runtime) return;
        runtime.setPointerLocked(runtime.isPointerLocked());
    };
    const onLockError = () => runtime?.setPointerLocked(false);
    document.addEventListener('pointerlockchange', onLockChange);
    document.addEventListener('pointerlockerror', onLockError);

    stageWrap.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && !settingsShade.hidden) {
            e.preventDefault();
            closeSettings();
            return;
        }
        if (!runtime?.vm) return;
        if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement
            || e.target instanceof HTMLButtonElement) return;
        runtime.setKey(e.keyCode, true);
        runtime.wake('when_some_key_pressed', -1, e.keyCode);
        runtime.requestInputFrame();
        refreshInputView();
        // 방향키·스페이스로 페이지가 스크롤되면 조작이 안 된다.
        if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)) e.preventDefault();
    });
    stageWrap.addEventListener('keyup', (e) => {
        if (runtime?.vm) {
            runtime.setKey(e.keyCode, false);
            runtime.requestInputFrame();
            refreshInputView();
        }
    });

    // 포커스를 잃으면 눌린 키가 영원히 눌린 상태로 남는다.
    const onBlur = () => {
        if (!runtime) return;
        if (runtime.vm) runtime.clearKeys();
        runtime.setPointerDown(false);
    };
    window.addEventListener('blur', onBlur);
  // Hidden tabs must stop both clocks. Remember the VM, not just the player:
  // replacing/stopping a project while hidden must never resurrect old playback.
  let visibilityPlayback = null;
  const onVisibilityChange = () => {
    if (document.hidden) {
      if (runtime?.running) {
        visibilityPlayback = { runtime, vm: runtime.vm };
        onBlur();
        runtime.pause();
      }
    } else {
      const previous = visibilityPlayback;
      visibilityPlayback = null;
      if (previous && previous.runtime === runtime && previous.vm === runtime?.vm && !runtime.running && !stopped && pauseOverlay.hidden && cover.hidden) runtime.start();
    }
  };
  document.addEventListener('visibilitychange', onVisibilityChange);

    const nextFrame = () => new Promise((done) => {
        let settled = false;
        const finish = () => {
            if (!settled) {
                settled = true;
                done();
            }
        };
        requestAnimationFrame(finish);
        setTimeout(finish, 50);
    });

    function ensureRuntime() {
        if (runtime) return runtime;
        runtime = new EniwanRuntime(canvas, {
            extensionRead: createExtensionReader((...args) => fetch(...args)),
            onFrame,
            onPaint: paintOverlays,
            onAsk: showAsk,
            onInputFrame: refreshInputView,
            onError: (e) => showError(`실행 중 오류: ${e?.message ?? e}`),
        });
        runtime.setComputeLevel(current.computeLevel);
        runtime.setTurbo(current.turbo);
        runtime.setRenderQuality(current.renderQuality);
        runtime.setAxolotlMode(current.axolotlMode);
        runtime.setPreserveLoopYield(current.preserveLoopYield === true);
        syncDororongMode();
        runtime.setVolume(current.volume);
        buildDockControls();
        return runtime;
    }

    /** 속도 조절은 작품이 올라간 뒤에만 의미가 있어서 그때 만든다. */
    function buildDockControls() {
        if (computeSelect) return;
        computeSelect = dropdown(dockMid, '연산 단계', COMPUTE_LEVELS,
            (v) => `${v}단계`, current.computeLevel, (v) => {
                current.computeLevel = v;
                current.computeSetting = v;
                runtime?.setComputeLevel(v);
                coverCompute?.select(v);
                settingsCompute.value = String(v);
                applyRenderMode();
                persistSettings();
            });
        speedSelect = numberField(dockMid, '배속 ×', current.turbo, (v) => {
                current.turbo = v;
                runtime?.setTurbo(v);
                syncDororongMode();
                coverTurbo?.select(v);
                settingsTurbo.value = String(v);
                persistSettings();
            });
    }

    function buildCoverControls(analysis) {
        coverTierSelection?.dispose(); coverTierSelection = null;
        coverOptions.textContent = '';
        current.computeLevel = current.computeSetting || recommendedComputeLevel(analysis, runtime?.program);
        runtime?.setComputeLevel(current.computeLevel);
        applyRenderMode();
        computeSelect?.select(current.computeLevel);
        settingsCompute.value = String(current.computeSetting);
        const tierLabel = el('div', 'ev-cover-tier-label', coverOptions);
        const recommended = recommendedComputeLevel(analysis, runtime?.program);
        for (const option of settingsCompute.querySelectorAll('.ev-segment')) {
            option.classList.toggle('is-recommended', current.computeSetting === 0 && option.querySelector('input').value === String(recommended));
        }
        tierLabel.innerHTML = `<strong>성능 프로필</strong><span>추천값: ${recommended}단계</span>`;
        const tierRow = el('div', 'ev-cover-tier-row', coverOptions);
        const buttons = [];
        const computeLevelDescription = (value) => ({
            1: '1단계 · 모든 안정 최적화를 갖춘 빠른 기본 프로필입니다.',
            2: '2단계 · 상호작용을 유지하며 처리량과 캐시를 더 엽니다.',
            3: '3단계 · 대부분의 작품을 위한 표준 고성능 프로필입니다.',
            4: '4단계 · 대형 3D와 무거운 반복에 더 큰 한도를 제공합니다.',
            5: '5단계 · 실행 경로는 유지하며 안정 한도를 최대로 엽니다.',
        }[value] || '같은 고속 엔진에서 자원 한도를 선택합니다.');
        let recommend = null;
        const selectTier = (value) => {
            for (const button of buttons) button.classList.toggle('is-on', Number(button.dataset.value) === value);
            coverTierSelection?.sync();
        };
        for (const value of COMPUTE_LEVELS) {
            const button = el('button', 'ev-cover-tier', tierRow);
            button.type = 'button';
            button.dataset.value = String(value);
            button.textContent = `${value}단계`;
            button.classList.toggle('is-recommended', current.computeSetting === 0 && value === recommended);
            button.title = `${value}단계 연산 설정`;
            button.onclick = () => {
                current.computeLevel = value;
                current.computeSetting = value;
                runtime?.setComputeLevel(value);
                computeSelect?.select(value);
                settingsCompute.value = String(value);
                selectTier(value);
                recommend.textContent = computeLevelDescription(value);
                applyRenderMode();
                persistSettings();
            };
            buttons.push(button);
        }
        coverCompute = {
            select(value) {
                selectTier(Number(value));
                if (recommend) recommend.textContent = computeLevelDescription(Number(value));
            },
        };
        coverTierSelection = movingChoice(tierRow, buttons, button => button.classList.contains('is-on'));
        selectTier(current.computeLevel);
        recommend = el('p', 'ev-cover-recommend', coverOptions);
        recommend.textContent = computeLevelDescription(current.computeLevel);
        const autoSetting = el('button', 'ev-cover-auto-setting', coverOptions);
        autoSetting.type = 'button'; autoSetting.textContent = `추천 ${recommended}단계 적용`;
        autoSetting.onclick = applyRecommendedLevel;
        tierLabel.replaceChild(autoSetting, tierLabel.lastElementChild);

        const dororongRow = el('label', 'ev-cover-mode', coverOptions);
        const dororongCopy = el('span', 'ev-cover-mode-copy', dororongRow);
        el('strong', '', dororongCopy).textContent = '도로롱 모드';
        el('small', '', dororongCopy).textContent = '한 프레임의 처리 시간 안에서 여러 계산을 묶어 실행해요. ‘연속 처리’와 함께 쓰면 계산 사이 대기도 줄여요.';
        coverDororong = el('input', 'ev-setting-check ev-cover-dororong-check', dororongRow);
        coverDororong.type = 'checkbox';
        coverDororong.setAttribute('aria-label', '도로롱 모드');
        el('span', 'ev-switch', dororongRow).setAttribute('aria-hidden', 'true');
        coverDororong.onchange = () => {
            if (current.turbo > 1) return;
            current.dororongMode = coverDororong.checked;
            syncDororongMode();
            persistSettings();
        };
        syncDororongMode();
        /* 배속은 실행 중 도구 막대와 설정에서 조절한다. 시작 화면은 실행 결정을 단순하게 둔다. */
        coverTurbo = {
            select(value) { settingsTurbo.value = String(value); },
        };
    }

    function paintCoverStats(analysis, program, compileMs) {
        tierChip.textContent = `Dorongi v${DORONGI_VERSION} · 권장 ${recommendedComputeLevel(analysis, runtime?.program)}단계`;
        tierChip.className = `ev-chip ev-chip--t${analysis.tier}`;
        const recommendedLevel = recommendedComputeLevel(analysis, runtime?.program);
        diagNodes.tier.innerHTML = `${recommendedLevel}/5<span class="ev-step-scale" aria-hidden="true">${Array.from({length:5}, (_, i) => `<i${i < recommendedLevel ? ' class="is-filled"' : ''}></i>`).join('')}</span>`;
        coverStats.textContent = '';
        const rows = [
            ['호환성', '정상'],
            ['추천', `${current.computeLevel}단계${analysis.metrics.recursive ? ' · 재귀' : ''}`],
            ['준비', `${compileMs.toFixed(1)} ms`],
        ];
        for (const [k, v] of rows) {
            const cell = el('div', 'ev-stat', coverStats);
            el('span', 'ev-stat-k', cell).textContent = k;
            el('span', 'ev-stat-v', cell).textContent = v;
        }
    }

    /**
     * 분석 → 컴파일 → 관문. 관문이 막으면 `onFallback`으로 끝내고 무대를 만들지
     * 않는다 — WebGL 컨텍스트를 만든 뒤 버리면 그만큼 그래픽 메모리가 묶인다.
     */
    async function bootProject(project, label, thumbs, generation = loadGeneration) {
        if (disposed || generation !== loadGeneration) return;
        resetPressureWarning();
        fileAsk.hide();
        cover.classList.remove('shows-initial-stage');
        coverArt.style.removeProperty('background-image');
        normalizeProject(project);
        // A static artwork is a normal native-player case, not a VM failure.
        // The content bridge only explains this when the user explicitly
        // requested Dorongi; automatic startup quietly returns to Entry.
        if (!hasProjectBlocks(project)) {
            onFallback('실행할 블록이 없는 작품입니다. 엔트리 원본으로 실행해 주세요.');
            return;
        }
        buildVariableMonitors(project.variables);
        buildTableMonitors(project.tables);
        coverLine.textContent = 'Dorongi로 옮기는 중…';
        await nextFrame();
        if (disposed || generation !== loadGeneration) return;

        let result;
        try {
            result = await ensureRuntime().load(project, label);
        } catch (e) {
            if (disposed || generation !== loadGeneration) return;
            coverLine.textContent = '';
            showError(`컴파일 실패: ${e?.message ?? e}`);
            return;
        }
        if (disposed || generation !== loadGeneration) return;

        const { analysis, program, compileMs } = result;
        runtime.setTessCompatibility(current.tessMode);
        applyDutEnvironment();
        syncDororongMode();
        applyEnvironment();
        applyRenderMode();
        buildCoverControls(analysis);
        const gate = decideGate({ analysis, program, force: current.force });
        launchWarning = gate.code === 'forced' ? '일부 블록을 건너뛰고 실행해요. 작품이 다르게 동작할 수 있어요.' : null;
        configureEnvironmentNotices(program);
        if (!gate.run) {
            onFallback(gate.reason);
            return;
        }

        // 닉네임을 읽는 작품에만, **시작하기 전에 한 번** 받아 둔다. 블록이
        // 읽는 순간에 받으러 가면 그 틱이 네트워크를 기다리게 된다.
        if (program.usesNickname) {
            const nickname = await fetchNickname();
            if (disposed || generation !== loadGeneration) return;
            runtime.vm?.setHostText(HOST_NICKNAME, nickname);
        }

        if (disposed || generation !== loadGeneration) return;

        const versionStatus = await versionCheckPromise;
        if (disposed || generation !== loadGeneration) return;

        booted = true;
        coverSettings.disabled = false;
        coverBoost.hidden = false;
        paintCoverBoost();
        lastStats = {
            fps: 0, frameMs: 0, logicMs: 0, renderMs: 0, triangles: 0, drawCalls: 0,
            overruns: 0, tier: analysis.tier, name: label,
            steps: program.code ? program.code.length : 0, running: false,
        };
        paintCoverStats(analysis, program, compileMs);
        const tryCover = index => {
            if (disposed || generation !== loadGeneration || cover.hidden) return;
            if (index >= thumbs.length) {
                if (root.dataset.eniwanvmSource === 'server') {
                    runtime.renderStaticFrame();
                    cover.classList.add('shows-initial-stage');
                }
                return;
            }
            const url = thumbs[index];
            const image = new Image();
            image.onload = () => {
                if (!disposed && generation === loadGeneration) coverArt.style.backgroundImage = `url("${url}")`;
            };
            image.onerror = () => tryCover(index + 1);
            image.src = url;
        };
        tryCover(0);
        coverDescription.textContent = '엔트리 작품을 Dorongi VM으로 더 빠르고 안정적으로 실행합니다.';

        if (versionStatus?.required) {
            updateBlocked = true;
            const currentVer = versionStatus.currentVersion || DORONGI_VERSION;
            const needVer = versionStatus.latestVersion || versionStatus.minVersion || '';
            coverUpdateTitle.textContent = needVer
                ? `업데이트가 필요합니다 (v${currentVer} → v${needVer})`
                : '업데이트가 필요합니다';
            coverUpdateBody.textContent = versionStatus.message
                || '이전 버전의 Dorongi에서는 작품을 실행할 수 없습니다. 최신 버전으로 업데이트해 주세요.';
            if (versionStatus.storeUrl) {
                try {
                    const parsed = new URL(versionStatus.storeUrl);
                    if (parsed.protocol === 'https:') {
                        coverUpdateLink.href = parsed.href;
                        coverUpdateLink.hidden = false;
                    }
                } catch {
                    coverUpdateLink.hidden = true;
                }
            } else {
                coverUpdateLink.hidden = true;
            }
            coverUpdate.hidden = false;
            coverLine.textContent = '버전이 맞지 않아 실행이 잠겼습니다. 업데이트 후 다시 시도해 주세요.';
            coverLine.classList.add('is-warn');
            goButton.hidden = true;
            goButton.disabled = true;
            playButton.disabled = true;
            stopButton.disabled = true;
        } else {
            updateBlocked = false;
            coverUpdate.hidden = true;
            coverLine.textContent = gate.code === 'forced'
                ? '미지원 블록을 제외하고 실행합니다. 작품 결과가 달라질 수 있습니다.'
                : '호환성 검사를 통과했습니다.';
            coverLine.classList.toggle('is-warn', gate.code === 'forced');
            goButton.disabled = false;
            goButton.hidden = false;
            playButton.disabled = false;
            stopButton.disabled = root.classList.contains('has-engine-switch');
        }
        // 컴파일과 자산 준비까지만 끝낸다. 작품 로직은 사용자가 가운데 시작
        // 버튼을 누른 뒤에만 돈다. 표지에서 실행 예산을 고를 시간도 보장한다.
        root.classList.add('is-idle');
        coverCard.hidden = false;
        recordDiagnostic('ready');
    }

    async function load() {
        const generation = ++loadGeneration;
        coverCard.hidden = true;
        // Prefer the exact project already held by the Entry editor. This keeps
        // unsaved edits and imported projects and avoids a server round trip.
        const live = initialSource || await readCurrentEntryProject(projectId);
        if (disposed || generation !== loadGeneration) return;
        if (live) {
            root.dataset.eniwanvmSource = live.source;
            await bootProject(live.project, live.name, projectThumbnailCandidates(live.project.thumb), generation);
            return;
        }

        let work;
        try {
            work = await fetchWork(projectId, groupId);
        } catch (e) {
            if (generation !== loadGeneration) return;
            coverLine.textContent = '';
            showError(e?.message ?? String(e));
            return;
        }
        if (disposed || generation !== loadGeneration) return;
        root.dataset.eniwanvmSource = 'server';

        // graphql이 주는 모양은 `.ent` 안의 project.json과 같다 — 변환기가 필요 없다.
        // 장면 목록(`scenes`)까지 같이 넘긴다: 이걸 빼면 두 번째 장면의 코드가
        // 첫 장면에서 같이 돌고 `장면 시작하기`가 갈 곳을 못 찾는다.
        await bootProject(
            {
                objects: work.objects,
                variables: work.variables,
                messages: work.messages,
                functions: work.functions,
                scenes: work.scenes,
                tables: work.tables,
                learning: work.learning,
            },
            String(work.name ?? projectId),
            projectThumbnailCandidates(work.thumb, document, {projectId, nativeCover: host.dataset.eniwanvmNativeCover}),
            generation,
        );
    }

    transitionLayer(cover, true, coverCard);
    void load();

    // ── 바깥에서 쓰는 것 ─────────────────────────────────────────────────

    return {
        /** 팝업이 읽는 지금 상태. 아직 아무것도 안 올라갔으면 null. */
        stats: () => lastStats,

        /**
         * 페이지가 무대를 다시 그려 자리가 새로 생겼을 때 — 실행기를 **옮겨 심는다.**
         * 새로 올리지 않는다: 그러면 작품을 다시 불러오고 컴파일하고, 돌던 작품이
         * 처음으로 돌아간다. 캔버스는 자리를 옮겨도 WebGL 컨텍스트를 잃지 않는다.
         */
        attach(nextHost) {
            if (disposed || !nextHost || root.parentElement === nextHost) return;
            nextHost.appendChild(root);
        },
        reloadLocal() {
            if (!disposed) void load();
        },
        useExternalEngineSwitch() {
            if (!disposed) root.classList.add('has-engine-switch');
        },
        async updateSource(source) {
            if (disposed || !source?.project) return;
            const resume = runtime?.running === true;
            initialSource = source;
            runtime?.stop();
            booted = false; stopped = false;
            root.classList.remove('is-stopped', 'is-running');
            transitionLayer(cover, true, coverCard);
            transitionLayer(pauseOverlay, false, pauseCard);
            goButton.disabled = true;
            // ensureRuntime().load reuses TextureCache / SoundBank. Only the
            // bytecode, VM state and pen buffers are replaced, not the GL context.
            await load();
            if (!disposed && booted && resume) startWork();
        },

        setSettings(next) {
            current.force = next.force;
            forceToggle.checked = current.force === true;
            if (next.computeLevel !== current.computeSetting) {
                current.computeSetting = next.computeLevel;
                const level = next.computeLevel || recommendedComputeLevel(runtime?.analysis, runtime?.program);
                current.computeLevel = level;
                runtime?.setComputeLevel(level);
                applyRenderMode();
                computeSelect?.select(level);
                coverCompute?.select(level);
            }
            if (next.turbo !== current.turbo) {
                current.turbo = next.turbo;
                runtime?.setTurbo(next.turbo);
                speedSelect?.select(next.turbo);
                coverTurbo?.select(next.turbo);
            }
            settingsCompute.value = String(current.computeSetting);
            settingsTurbo.value = String(current.turbo);
            current.dororongMode = next.dororongMode === true;
            syncDororongMode();
            current.preserveLoopYield = next.preserveLoopYield === true;
            preserveLoopYieldToggle.value = current.preserveLoopYield ? 'keep' : 'fast';
            runtime?.setPreserveLoopYield?.(current.preserveLoopYield);
            current.axolotlMode = next.axolotlMode === true;
            axolotlModeToggle.checked = current.axolotlMode;
            runtime?.setAxolotlMode(current.axolotlMode);
            if (next.renderMode !== current.renderMode) {
                current.renderMode = next.renderMode;
                renderModeSelect.value = next.renderMode;
                applyRenderMode();
            }
            applyAppearance(next);
            if (next.renderQuality !== current.renderQuality) {
                current.renderQuality = next.renderQuality;
                renderQualitySelect.value = next.renderQuality;
                applyRenderQuality();
            }
            if (next.deviceType !== current.deviceMode) {
                current.deviceMode = next.deviceType;
                deviceModeSelect.value = next.deviceType;
            }
            if (next.touchMode !== current.touchMode) {
                current.touchMode = next.touchMode;
                touchModeSelect.value = next.touchMode;
            }
            current.boostMode = next.boostMode === true;
            boostToggle.checked = current.boostMode;
            paintCoverBoost();
            current.tessMode = next.tessMode;
            tessModeSelect.value = current.tessMode;
            current.dutMode = ['auto', 'on', 'off'].includes(next.dutMode) ? next.dutMode : next.dutMode === true ? 'on' : next.dutMode === false ? 'off' : 'auto';
            dutModeSelect.value = current.dutMode;
            current.diagnostics = next.diagnostics === true;
            diagnosticsToggle.checked = current.diagnostics;
            root.classList.toggle('show-diagnostics', current.diagnostics);
            if (Number.isFinite(Number(next.volume)) && Number(next.volume) !== current.volume) {
                current.volume = Math.max(0, Math.min(100, Math.round(Number(next.volume))));
                volumeInput.value = String(current.volume); paintVolumeValue();
                volumeSetting.value = String(current.volume);
                volumeSetting.previousElementSibling.textContent = `${current.volume}%`;
                volumeIcon.innerHTML = current.volume === 0 ? ICON.muted : ICON.sound;
                runtime?.setVolume?.(current.volume);
            }
            forceToggle.checked = current.force === true;
            applyEnvironment();
            runtime?.setTessCompatibility(current.tessMode);
            applyDutEnvironment();
            updateSettingsSummary();
        },

        dispose() {
            if (disposed) return;
            disposed = true;
            updateNotice?.dispose();
            loadGeneration++;
            fileAsk.dispose();
            keyboardToast.dispose();
            computeSelection.dispose(); coverTierSelection?.dispose(); clearTimeout(overviewMotionTimer);
            for (const value of [...summaryValues, ...modeSummaryValues, ...reportedSummaryValues]) value._evCountAnimations?.forEach(animation => animation.cancel());
            document.removeEventListener('fullscreenchange', onFullscreen);
            document.removeEventListener('pointerlockchange', onLockChange);
            document.removeEventListener('pointerlockerror', onLockError);
        document.removeEventListener('paste', onPaste);
            window.removeEventListener('pointerup', onPointerUp);
            window.removeEventListener('pointercancel', onPointerUp);
            stageWrap.removeEventListener('lostpointercapture', onPointerUp);
            window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      visibilityPlayback = null;
            for (const state of layerTransitions.values()) state.animations.forEach(animation => animation.cancel());
            layerTransitions.clear();
            runtime?.dispose();
            runtime = null;
            root.remove();
        },
    };
}

export default mountPlayer;
