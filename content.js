/**
 * 격리 월드(content script) — document_start에 돈다.
 *
 * 작품 페이지는 작품을 직접 실행하지 않는다. `/iframe/<작품id>`를 가리키는 iframe이
 * 실행한다. 그래서 **그 iframe이 주소를 따라가기 전에** `about:blank`로 비운다.
 * 비우는 순간이 늦으면 엔트리 런타임과 그에 딸린 수 MB를 이미 받아 버리고, 받은 뒤에는
 * 되돌릴 방법이 없다(로드를 취소해도 메모리에 남은 엔진이 소리를 내기 시작한다).
 *
 * 비운 iframe을 **지우지는 않는다.** 페이지가 `.wrapper iframe { height: … }`로
 * 플레이어 크기를 뷰포트에 맞춰 계산하므로, 그 박스가 우리 무대를 얹을 자리다.
 * 지우면 박스가 접히고, 페이지 자신의 뷰 코드도 사라진 노드를 찾다 터진다.
 *
 * EniwanVM은 **펜/도형 작품 전용**이다(소리·복제본은 되지만 모양 그림을 안 그린다).
 * 그래서 옮길 수 없는
 * 작품은 비운 iframe에 주소를 돌려줘 엔트리 원본으로 실행시킨다 — 이 되돌리기가
 * 이 파일의 절반이다. 빈 무대를 보여 주는 것보다 원본으로 도는 쪽이 항상 낫다.
 */

const api = globalThis.browser ?? globalThis.chrome;
const CONTENT_BUILD = '20261128.text-play2';
const CONTENT_VERSION = api.runtime.getManifest?.().version || 'unknown';

const IFRAME_MARK = '/iframe/';
/** 이미 가로챈 프레임 표시 — `data-eniwanvm-held` */
const HELD = 'eniwanvmHeld';

const THEME_PALETTES = ['fog', 'sage', 'oat', 'dusty-rose', 'iris', 'deep-teal',
    'rose-pine', 'catppuccin', 'solarized'];
const LEGACY_PALETTES = Object.freeze({
    plum: 'dusty-rose', teal: 'deep-teal', stone: 'oat', cloud: 'fog',
    blue: 'fog', clay: 'iris', cyan: 'deep-teal', indigo: 'iris',
    ruby: 'dusty-rose', orange: 'oat',
});


const DEFAULTS = {
    enabled: true,
    /** 0은 작품 분석 결과에 따른 자동 추천. */
    computeLevel: 0,
    turbo: 1,
    /** 미지원 블록이 있어도 강행한다. 기본 꺼짐 — "돌긴 도는데 틀린" 쪽이 제일 나쁘다. */
    force: false,
    boostMode: false,
    deviceType: 'auto',
    touchMode: 'auto',
    renderMode: 'auto',
    renderQuality: 'auto',
    theme: 'plum',
    themeMode: null,
    themePalette: null,
    tessMode: 'auto',
    dutMode: 'auto',
    dororongMode: false,
    preserveLoopYield: false,
    axolotlMode: false,
    diagnostics: false,
    volume: 100,
};

/** Signed UI speed: -N is N times slower; zero is normal speed. */
function normalizeTurboSetting(value) {
    const n = Number(value);
    if (!Number.isFinite(n) || n === 0) return 1;
    return Math.sign(n) * Math.max(1, Math.min(16, Math.abs(n)));
}
function sanitizeSettings(raw) {
    const source = raw && typeof raw === 'object' ? raw : {};
    const compute = Math.max(0, Math.min(5, Math.round(Number(source.computeLevel) || 0)));
    const pick = (value, allowed, fallback) => allowed.includes(value) ? value : fallback;
    const legacy = typeof source.theme === 'string' ? source.theme : '';
    const legacyKey = legacy === 'navy' ? 'cloud' : legacy.replace(/-dark$/, '');
    const mappedLegacy = LEGACY_PALETTES[legacyKey] ?? legacyKey;
    const legacyPalette = THEME_PALETTES.includes(mappedLegacy) ? mappedLegacy : 'fog';
    const legacyDark = THEME_PALETTES.includes(mappedLegacy) && (legacy === 'navy' || legacy.endsWith('-dark'));
    return {
        enabled: source.enabled !== false,
        computeLevel: compute,
        turbo: normalizeTurboSetting(source.turbo),
        force: source.force === true,
        boostMode: source.boostMode === true,
        deviceType: pick(source.deviceType, ['auto', 'desktop', 'tablet', 'mobile'], 'auto'),
        touchMode: pick(source.touchMode, ['auto', 'on', 'off'], 'auto'),
        renderMode: pick(source.renderMode, ['auto', '60', '120', 'max'], 'auto'),
        renderQuality: pick(source.renderQuality, ['auto', '1', '0.75', '0.5'], 'auto'),
        themeMode: pick(source.themeMode, ['light', 'dark'], legacyDark ? 'dark' : 'light'),
        themePalette: pick(LEGACY_PALETTES[source.themePalette] ?? source.themePalette, THEME_PALETTES, legacyPalette),
        tessMode: pick(source.tessMode, ['auto', 'on', 'off'], 'auto'),
        dutMode: pick(source.dutMode === true ? 'on' : source.dutMode === false ? 'off' : source.dutMode, ['auto', 'on', 'off'], 'auto'),
        dororongMode: source.dororongMode === true,
        preserveLoopYield: source.preserveLoopYield === true,
        axolotlMode: source.axolotlMode === true,
        diagnostics: source.diagnostics === true,
        volume: Math.max(0, Math.min(100, Math.round(Number(source.volume ?? 100)))),
    };
}

/** null = 설정이 아직 안 왔다. 그동안에도 프레임은 비워 둔다(되돌리기는 공짜니까). */
let enabled = null;
let settings = { ...DEFAULTS };
let injected = false;
let localEntUrl = '';
let localEntMeta = null;
let pageModuleReady = false;
let sentLocalEntUrl = '';
const changedSettings = new Set();

function postLocalEnt(force = false) {
    if (!pageModuleReady || !localEntMeta) return;
    if (!force && sentLocalEntUrl === localEntMeta.url) return;
    sentLocalEntUrl = localEntMeta.url;
    post({ __eniwanvm: 'local-ent', ...localEntMeta });
}

// Entry의 serializer는 로컬 꾸러미 자산을 temp/... 문자열로만 남긴다. 파일 선택
// 순간의 Blob을 document_start에서 보관해 페이지 VM이 원본 그림과 소리를 풀게 한다.
document.addEventListener('change', (event) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || input.type !== 'file') return;
    const file = [...(input.files || [])].find((item) => /\.ent$/i.test(item.name));
    if (!file) return;
    if (localEntUrl) URL.revokeObjectURL(localEntUrl);
    localEntUrl = URL.createObjectURL(file);
    localEntMeta = { url: localEntUrl, name: file.name, size: file.size };
    postLocalEnt();
}, true);

/**
 * 가로챈 프레임들. `host`는 우리가 꽂은 자리인데 **항목이 살아 있는 동안 계속
 * 같은 노드를 쓴다** — 페이지가 무대를 다시 그려도 이 노드를 옮겨 꽂을 뿐이라,
 * 그 안에 올라간 실행기와 돌고 있는 작품이 그대로 유지된다.
 * @type {{frame: HTMLIFrameElement, src: string, id: string, host: HTMLElement|null,
 *         positioned: boolean, released: boolean}[]}
 */
const held = [];
const INERT_DOCUMENT = '<!doctype html><html data-dorongi-inert="1"><head><meta charset="utf-8"></head><body></body></html>';
const MAX_CAPTURE_NAVIGATIONS = 3;

// A button in a particular player switches that project, not the global
// preference. Otherwise its storage echo re-enters applyAll during mounting.
function enabledFor(item) {
    return item.localEnabled ?? enabled;
}

function rememberNativeFrame(item) {
    const { frame } = item;
    item.nativeSrcdoc = frame.getAttribute('srcdoc');
    item.nativeVisibility = frame.style.getPropertyValue('visibility');
    item.nativeVisibilityPriority = frame.style.getPropertyPriority('visibility');
    item.nativeComputedVisibility = getComputedStyle(frame).visibility;
}

// Cooperate with a runner already attached to THIS project, without changing
// its extension preferences. A scan disposes only disconnected peer players;
// unlike its unmount command it does not stop other projects on the page.
function parkPeerPlayers(item) {
    if (!item.ownsPlayer) return;
    let changed = false;
    for (const host of [...(item.frame.parentElement?.children || [])]) {
        if (host.dataset?.tessvmProject !== item.id) continue;
        // Only the most recent mount is needed for hand-back. Never retain
        // an unbounded history of disposed canvases on repeated peer changes.
        item.parkedPeers = [host];
        host.remove();
        changed = true;
    }
    if (changed) window.postMessage({ __tessvm: 'scan' }, location.origin);
}

function restorePeerPlayers(item) {
    const peers = item.parkedPeers || [];
    item.parkedPeers = [];
    if (!item.frame.isConnected) return false;
    const current = [...(item.frame.parentElement?.children || [])]
        .some(host => host.dataset?.tessvmProject === item.id);
    if (!peers.length) return current;
    if (!current) item.frame.after(peers.at(-1));
    window.postMessage({ __tessvm: 'scan' }, location.origin);
    return true;
}

function enableItem(item) {
    if ((!item.released && item.host?.dataset.eniwanvmState !== 'error') || !item.frame.isConnected) return;
    if (item.host?.dataset.eniwanvmState === 'error') { item.host.remove(); item.host = null; }
    if (item.frame.getAttribute('srcdoc') !== INERT_DOCUMENT) rememberNativeFrame(item);
    item.frame.parentElement?.querySelector('.ev-badge')?.remove();
    item.fallbackReason = '';
    delete item.frame.dataset.eniwanvmReason;
    item.localEnabled = true;
    item.explicitSwitch = true;
    item.captureNavigations = 0;
    item.capturedFrame = null;
    item.released = false;
    mount(item);
}

function ensureSwitchStyles() {
    if (document.getElementById?.('ev-switch-layout')) return;
    const link = document.createElement('link');
    link.rel = 'stylesheet'; link.href = api.runtime.getURL('controls.css');
    const style = document.createElement('style'); style.id = 'ev-switch-layout';
    style.textContent = '.ev-native-row{display:flex;justify-content:flex-end;position:relative;box-sizing:border-box;width:100%;padding:6px 8px;min-height:42px;background:transparent}.ev-native-row[hidden]{display:none!important}.ev-switch-error{position:absolute;inset:0;box-sizing:border-box;display:flex;flex-direction:column;justify-content:center;align-items:center;gap:12px;padding:24px;background:#fff;color:#344052;font:14px/1.5 sans-serif}.ev-switch-error p{max-width:100%;overflow-wrap:anywhere;margin:0}.ev-switch-actions{display:flex;gap:8px}';
    (document.head || document.documentElement).append(link, style);
}

function syncNativeRow(item) {
    if (!item.frame.isConnected) { item.nativeRow?.remove(); return; }
    const wrapper = item.frame.parentElement;
    if (!wrapper?.parentElement) return;
    if (!item.nativeRow) {
        ensureSwitchStyles();
        const row = document.createElement('div'); row.className = 'ev-native-row';
        row.dataset.eniwanvmEngineFor = item.id;
        const button = document.createElement('button');
        button.type = 'button'; button.className = 'ev-engine-control ev-control-light';
        button.setAttribute('role', 'switch'); button.setAttribute('aria-checked', 'false');
        button.setAttribute('aria-label', 'Dorongi 고속 실행기로 전환');
        button.dataset.eniwanvmBuild = CONTENT_BUILD;
        const label = document.createElement('span'); label.className = 'ev-control-label'; label.textContent = 'Entry';
        const track = document.createElement('span'); track.className = 'ev-control-track'; track.setAttribute('aria-hidden', 'true');
        button.append(label, track);
        button.onclick = event => {
            event.preventDefault(); event.stopPropagation();
            if (item.released || item.host?.dataset.eniwanvmState === 'error') enableItem(item);
            else {
                item.localEnabled = false; item.explicitSwitch = false;
                releaseItem(item);
                post({ __eniwanvm:'scan' });
            }
        };
        row.append(button); item.nativeRow = row;
        item.engineButton = button; item.engineLabel = label;
    }
    const active = !item.released && item.frame.dataset.eniwanvmSwitch === 'dorongi';
    const engineName = active ? 'Dorongi' : 'Entry';
    if (item.engineLabel.textContent !== engineName) item.engineLabel.textContent = engineName;
    item.engineButton.setAttribute('aria-checked',String(active));
    item.engineButton.setAttribute('aria-label',active ? '엔트리 원본 실행기로 전환' : 'Dorongi 고속 실행기로 전환');
    if (!item.nativeRow.isConnected || wrapper.nextElementSibling !== item.nativeRow) wrapper.after(item.nativeRow);
}

function showSwitchFailure(item, reason) {
    cancelPendingMount(item);
    item.fallbackReason = String(reason || '실행기를 시작하지 못했습니다').slice(0, 200);
    item.frame.dataset.eniwanvmReason = item.fallbackReason;
    item.frame.dataset.eniwanvmSwitch = 'error';
    item.frame.style.visibility = 'hidden';
    ensureSwitchStyles();
    if (!item.host) {
        item.host = document.createElement('div'); item.host.className = 'ev-host';
        item.host.dataset.eniwanvmProject = item.id;
        const parent = item.frame.parentElement;
        if (parent && getComputedStyle(parent).position === 'static') { parent.style.position = 'relative'; item.positioned = true; }
        item.frame.after(item.host);
    }
    item.host.dataset.eniwanvmState = 'error';
    const card = document.createElement('section'); card.className = 'ev-switch-error';
    const title = document.createElement('strong'); title.textContent = 'Dorongi로 전환하지 못했습니다';
    const text = document.createElement('p'); text.textContent = item.fallbackReason;
    const actions = document.createElement('div'); actions.className = 'ev-switch-actions';
    const original = document.createElement('button'); original.type = 'button'; original.textContent = '원본으로 실행'; original.className = 'ev-engine-control ev-control-light';
    original.onclick = () => { item.explicitSwitch = false; releaseItem(item); post({ __eniwanvm: 'scan' }); };
    actions.append(original); card.append(title, text, actions);
    item.host.replaceChildren(card);
    // Do not remove srcdoc or reload Entry behind an explicit switch failure.
}

function idOf(src) {
    return /\/iframe\/([^/?#]+)/.exec(src)?.[1] ?? null;
}

function post(message) {
    window.postMessage({ ...message, __eniwanvm: message.__eniwanvm }, location.origin);
}

// ── 페이지 월드 주입 ──────────────────────────────────────────────────────

/** 페이지 쪽 실행기를 한 번만 올린다. 격리 월드에서는 WebGL 무대를 페이지에 붙일 수 없다. */
function inject() {
    if (injected) return;
    injected = true;
    const parent = document.head ?? document.documentElement;

    const style = document.createElement('link');
    style.rel = 'stylesheet';
    style.href = api.runtime.getURL('player.css');

    const script = document.createElement('script');
    script.type = 'module';
    script.src = api.runtime.getURL('page/main.js');
    // 실행기가 끝내 안 오면 빈 박스만 남는다. 그럴 땐 원본으로 돌려주는 게 맞다 —
    // 확장이 깨진 것 때문에 작품을 못 보게 만들 이유가 없다.
    script.onerror = () => {
        injected = false;
        pageModuleReady = false;
        for (const item of held) {
            if (item.explicitSwitch && inertDocumentReady(item.frame)) showSwitchFailure(item, '실행기 모듈을 불러오지 못했습니다');
            else releaseItem(item, '실행기를 불러오지 못했습니다');
        }
    };
    script.onload = () => {
        pageModuleReady = true;
        post({ __eniwanvm: 'settings', settings });
        postLocalEnt(true);
    };
    parent.append(style, script);
}

// ── 가로채기 / 되돌리기 ───────────────────────────────────────────────────

function readNativeCover(frame) {
    try {
        const doc = frame.contentDocument;
        const curtain = doc?.querySelector('.entryRunButtonBigMinimizeCurtain');
        const wrapper = doc?.querySelector('#entryCanvasWrapper');
        const image = curtain?.querySelector(':scope > img') ?? wrapper?.querySelector(':scope > img');
        const coverRect = (curtain ?? wrapper)?.getBoundingClientRect();
        const imageRect = image?.getBoundingClientRect();
        const stageImage = coverRect?.width > 0 && imageRect?.width >= coverRect.width / 2
            && imageRect.height >= coverRect.height / 2;
        const sources = [stageImage ? (image.currentSrc || image.src) : null];
        for (const element of [curtain, wrapper]) {
            const background = element && doc.defaultView.getComputedStyle(element).backgroundImage;
            sources.push(/^url\(["']?(.*?)["']?\)$/.exec(background || '')?.[1]);
        }
        for (const source of sources) {
            if (!source) continue;
            const url = new URL(source, doc.baseURI);
            if (/^https?:$/.test(url.protocol) && url.origin === location.origin
                && !/\/img\/defaultOgImage\.png$/i.test(url.pathname)) return url.href;
        }
    } catch { /* The original document can already be unloaded or inaccessible. */ }
    return '';
}

function capture(item) {
    item.ownsPlayer = true;
    parkPeerPlayers(item);
    const alreadyCaptured = item.frame.getAttribute('srcdoc') === INERT_DOCUMENT;
    if (!alreadyCaptured) item.nativeCover = readNativeCover(item.frame);
    item.frame.style.visibility = 'hidden';
    if (alreadyCaptured) return true;
    // Host owns src. Use srcdoc once rather than navigating against its writes.
    // A competing srcdoc owner must end the switch, not start another loop.
    if (item.capturedFrame === item.frame || (item.captureNavigations || 0) >= MAX_CAPTURE_NAVIGATIONS) {
        releaseItem(item, '원본 iframe의 문서 변경이 반복되어 전환을 중단했습니다');
        if (injected) post({ __eniwanvm: 'scan' });
        return false;
    }
    item.capturedFrame = item.frame;
    item.captureNavigations = (item.captureNavigations || 0) + 1;
    item.frame.setAttribute('srcdoc', INERT_DOCUMENT);
    return true;
}

function inertDocumentReady(frame) {
    try {
        return frame.getAttribute('srcdoc') === INERT_DOCUMENT
            && frame.contentDocument?.URL === 'about:srcdoc'
            && frame.contentDocument.readyState === 'complete'
            && frame.contentDocument.documentElement?.getAttribute('data-dorongi-inert') === '1';
    } catch { return false; }
}

function cancelPendingMount(item) {
    item.pendingMount?.cancel();
}

// Document replacement is asynchronous. A warm Entry iframe can still
// own its engine, textures and event loop when a scan message is delivered.
// Do not allocate another runtime until the inert srcdoc has committed.
function waitForInertDocument(item) {
    if (item.pendingMount) return;
    const frame = item.frame;
    let timer;
    const pending = {
        cancel() {
            frame.removeEventListener('load', onLoad);
            clearTimeout(timer);
            if (item.pendingMount === pending) item.pendingMount = null;
        },
    };
    const onLoad = () => {
        if (item.pendingMount !== pending || !inertDocumentReady(frame)) return;
        pending.cancel();
        if (!item.released && item.frame === frame && frame.isConnected && enabledFor(item)) mount(item);
    };
    item.pendingMount = pending;
    frame.dataset.eniwanvmSwitch = 'unloading-entry';
    frame.addEventListener('load', onLoad);
    timer = setTimeout(() => {
        if (item.pendingMount !== pending) return;
        pending.cancel();
        if (!frame.isConnected || item.frame !== frame) return;
        releaseItem(item, '원본 실행기 종료를 확인하지 못해 전환을 취소했습니다');
    }, 8000);
    if (!capture(item)) return;
    onLoad();
}

function mount(item) {
    if (item.released || !item.frame.isConnected) return;
    if (!inertDocumentReady(item.frame)) { waitForInertDocument(item); return; }
    cancelPendingMount(item);
    if (!capture(item)) return;
    item.frame.dataset.eniwanvmSwitch = 'dorongi';

    // 자리는 **한 번만 만든다.** 다시 그릴 때마다 새로 만들면 그 안의 실행기도 새로
    // 올라가고, 작품을 처음부터 다시 불러오게 된다.
    if (!item.host) {
        item.host = document.createElement('div');
        item.host.className = 'ev-host';
        item.host.dataset.eniwanvmProject = item.id;
        const group = new URLSearchParams(location.search).get('groupId');
        if (group) item.host.dataset.eniwanvmGroup = group;
    }
    if (item.nativeCover) item.host.dataset.eniwanvmNativeCover = item.nativeCover;
    else delete item.host.dataset.eniwanvmNativeCover;
    item.host.dataset.eniwanvmSettings = JSON.stringify(settings);
    if (item.host.dataset.eniwanvmState !== 'error') item.host.dataset.eniwanvmState = 'dorongi';

    const parent = item.frame.parentElement;
    if (item.layoutParent && item.layoutParent !== parent) delete item.layoutParent.dataset.eniwanvmLayout;
    if (parent && ['static', 'relative'].includes(getComputedStyle(parent).position)) {
        parent.dataset.eniwanvmLayout = 'relative';
        item.layoutParent = parent;
    }
    if (parent && getComputedStyle(parent).position === 'static') {
        parent.style.position = 'relative';
        item.positioned = true;
    }
    if (item.frame.nextElementSibling !== item.host) item.frame.after(item.host);

    syncNativeRow(item);

    inject();
    postLocalEnt();
    post({ __eniwanvm: 'scan' });
}

/**
 * 페이지 소유 src는 그대로 두고 srcdoc override만 해제하여 원본으로 복귀한다.
 * 복귀 이유는 진단 상태에만 남긴다. 원본 화면 위에 중복 알림을 만들지 않는다.
 */
function releaseItem(item, reason = '') {
    const changed = !item.released;
    item.released = true;
    if (reason || changed || !item.fallbackReason) {
        item.fallbackReason = String(reason || '확장 설정에 따라 원본으로 실행합니다').slice(0, 200);
    }
    item.frame.dataset.eniwanvmReason = item.fallbackReason;
    item.frame.parentElement?.querySelector('.ev-badge')?.remove();
    cancelPendingMount(item);
    item.frame.dataset.eniwanvmSwitch = 'native';
    if (item.host) item.host.dataset.eniwanvmState = 'native';
    item.host?.remove();
    item.host = null;
    if (item.layoutParent) {
        delete item.layoutParent.dataset.eniwanvmLayout;
        item.layoutParent = null;
    }
    // Disabling Dorongi hands back a previously active peer. Selecting Entry
    // within Dorongi keeps a single runner selected for this project.
    const handBack = enabledFor(item) === false && item.localEnabled == null;
    if (handBack) item.ownsPlayer = false;
    const peerRestored = handBack && restorePeerPlayers(item);
    if (item.positioned) {
        item.frame.parentElement?.style.removeProperty('position');
        item.positioned = false;
    }
    // Selecting the native player must expose it. A cached hidden value can
    // belong to an earlier takeover (including another extension), rather
    // than Entry's intended presentation. Do this once on release, never in
    // a style observer that would fight another runner.
    if (peerRestored) {
        item.frame.style.visibility = 'hidden';
    } else if (item.nativeVisibility === 'hidden' || item.frame.style.getPropertyValue('visibility') === 'hidden') {
        item.frame.style.setProperty('visibility', 'visible', item.nativeVisibilityPriority || '');
    } else if (item.nativeVisibility) {
        item.frame.style.setProperty('visibility', item.nativeVisibility, item.nativeVisibilityPriority || '');
    } else if (item.nativeComputedVisibility === 'visible') {
        item.frame.style.visibility = 'visible';
    } else {
        item.frame.style.removeProperty('visibility');
    }
    if (item.frame.getAttribute('srcdoc') === INERT_DOCUMENT) {
        if (item.nativeSrcdoc == null) item.frame.removeAttribute('srcdoc');
        else if (item.nativeSrcdoc !== INERT_DOCUMENT) item.frame.setAttribute('srcdoc', item.nativeSrcdoc);
    }
    // TessVM may have changed src to about:blank while our srcdoc was active.
    // Restore a known original URL once; never compete against normal src writes.
    if (!peerRestored && item.frame.dataset.tessvmHeld
        && item.frame.getAttribute('src') === 'about:blank' && idOf(item.src) === item.id) {
        item.frame.setAttribute('src', item.src);
    }
    item.capturedFrame = null;
    syncNativeRow(item);
}

function applyAll() {
    if (/^\/ws(?:\/|$)/.test(location.pathname)) inject();
    for (let i = held.length - 1; i >= 0; i -= 1) {
        const item = held[i];
        // 프레임이 잠깐 떨어져 있어도 자리가 살아 있으면 작품은 돌고 있는 중이다.
        // 둘 다 없을 때만 잊는다.
        if (!item.frame.isConnected && !item.host?.isConnected) {
            cancelPendingMount(item);
            held.splice(i, 1);
            continue;
        }
        if (enabledFor(item) && !item.released) mount(item);
        else if (enabledFor(item) === false) releaseItem(item);
    }
}

/**
 * 프레임이 나타나는 즉시 가로챈다. 설정이 아직 안 왔어도 비우는 것은 똑같이 한다 —
 * src는 페이지 소유로 유지하고, 설정 확정 전까지 inert srcdoc로 문서를 비운다.
 */
function hold(frame) {
    if (frame.dataset[HELD]) return;
    let src = frame.getAttribute('src') ?? '';
    // A peer can win document_start. Recover only an identifiable same-project
    // frame; a marker alone is not evidence that its runner is active.
    if (src === 'about:blank' && frame.dataset.tessvmHeld) {
        const peer = [...(frame.parentElement?.children || [])].find(host => host.dataset?.tessvmProject);
        const pageId = /^\/project\/([^/?#]+)/.exec(location.pathname || '')?.[1];
        const known = held.find(h => h.frame === frame)?.src;
        const id = peer?.dataset.tessvmProject || pageId;
        if (known) src = known;
        else if (id && /^[a-zA-Z0-9_-]+$/.test(id)) src = `/iframe/${id}`;
    }
    if (!src.includes(IFRAME_MARK)) return;
    const id = idOf(src);
    if (!id) return;

    frame.dataset[HELD] = '1';

    // 페이지가 무대를 다시 그리면 iframe 노드 자체가 새것으로 바뀐다. 같은 작품이면
    // **항목을 새로 만들지 않고 프레임만 갈아 끼운다** — 새로 만들면 자리도 실행기도
    // 새로 올라가서 작품을 처음부터 다시 불러온다.
    const item = held.find((h) => h.id === id) ?? null;
    if (item) {
        cancelPendingMount(item);
        item.frame = frame;
        item.src = src;
        item.nativeSrcdoc = frame.getAttribute('srcdoc');
    } else {
        held.push({ frame, src, id, nativeSrcdoc: frame.getAttribute('srcdoc'), host: null, positioned: false, released: false });
    }
    const target = item ?? held[held.length - 1];
    rememberNativeFrame(target);

    if (enabledFor(target) === null) capture(target);
    else if (enabledFor(target) && !target.released) mount(target);
    else if (enabledFor(target) === false) releaseItem(target);
}

function sweep(node) {
    if (enabled !== null && /^\/ws(?:\/|$)/.test(location.pathname)) inject();
    if (node instanceof HTMLIFrameElement) {
        hold(node);
        return;
    }
    if (node instanceof HTMLElement) {
        for (const frame of node.querySelectorAll('iframe')) hold(frame);
    }
}

// 프레임은 페이지의 뷰 코드가 쓰고, 주소는 노드와 함께 또는 한 박자 뒤에 붙는다 —
// 그래서 추가와 속성 변경을 둘 다 본다.
const observer = new MutationObserver((records) => {
    for (const record of records) {
        if (record.type === 'attributes') {
            const frame = record.target;
            if (!(frame instanceof HTMLIFrameElement)) continue;
            const item = held.find((h) => h.frame === frame);
            if (!item) {
                hold(frame);
            } else if (enabledFor(item) && !item.released) {
                // src updates do not navigate while our srcdoc owns the document.
                // If srcdoc ownership changes, capture ends the switch instead.
                capture(item);
            }
            continue;
        }
        for (const node of record.addedNodes) sweep(node);
        // 페이지가 우리 자리를 쓸어 갔다 → 같은 노드를 다시 꽂는다. 노드를 재사용하므로
        // 안에 있던 실행기와 돌고 있던 작품이 그대로 돌아온다.
        for (const node of record.removedNodes) {
            if (!(node instanceof HTMLElement)) continue;
            for (const item of held) {
                if (!item.host || item.released || !enabledFor(item)) continue;
                if (item.host === node || node.contains(item.host)) mount(item);
            }
        }
    }
    // React may remove a player without changing the URL. The page world's
    // route watcher cannot detect that: release the VM and references here.
    // Check connectivity after the entire batch so reparenting is harmless.
    let removedPlayer = false;
    for (let i = held.length - 1; i >= 0; i--) {
        const item = held[i];
        parkPeerPlayers(item);
        if (item.ownsPlayer && item.released && item.frame.getAttribute('src') === 'about:blank'
            && item.frame.dataset.tessvmHeld) releaseItem(item);
        if (item.frame.isConnected || item.host?.isConnected) continue;
        item.nativeRow?.remove();
        cancelPendingMount(item);
        if (item.layoutParent) delete item.layoutParent.dataset.eniwanvmLayout;
        delete item.frame.dataset[HELD];
        held.splice(i, 1);
        removedPlayer = true;
    }
    for (const item of held) syncNativeRow(item);
    if (removedPlayer && injected) post({ __eniwanvm: 'scan' });
});
observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['src', 'srcdoc'],
});
sweep(document.documentElement);

// ── 설정 ─────────────────────────────────────────────────────────────────

void api.storage.local.get(DEFAULTS).then((stored) => {
    const merged = {...stored};
    // A storage change may arrive before the initial read. Preserve only the
    // newer keys, while still initializing all untouched preferences.
    for (const key of changedSettings) merged[key] = key === 'enabled' ? enabled : settings[key];
    settings = sanitizeSettings(merged);
    enabled = settings.enabled;
    applyAll();
}).catch(() => {
    enabled = false;
    for (const item of held) releaseItem(item, '확장 설정을 읽지 못해 원본으로 실행합니다');
});

api.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    for (const key of Object.keys(changes)) changedSettings.add(key);

    if ('computeLevel' in changes) settings.computeLevel = Math.max(0,
                Math.min(5, Math.round(Number(changes.computeLevel.newValue) || 0)));
    if ('turbo' in changes) settings.turbo = normalizeTurboSetting(changes.turbo.newValue);
    if ('force' in changes) settings.force = changes.force.newValue === true;
    if ('boostMode' in changes) settings.boostMode = changes.boostMode.newValue === true;
    if ('deviceType' in changes) settings.deviceType = sanitizeSettings({ deviceType: changes.deviceType.newValue }).deviceType;
    if ('touchMode' in changes) settings.touchMode = sanitizeSettings({ touchMode: changes.touchMode.newValue }).touchMode;
    if ('renderMode' in changes) settings.renderMode = sanitizeSettings({ renderMode: changes.renderMode.newValue }).renderMode;
    if ('renderQuality' in changes) settings.renderQuality = sanitizeSettings({ renderQuality: changes.renderQuality.newValue }).renderQuality;
    const appearanceChanges = ['themeMode', 'themePalette'].filter(key =>
        key in changes && changes[key].oldValue !== changes[key].newValue);
    for (const key of appearanceChanges) {
        settings[key] = sanitizeSettings({ ...settings, [key]: changes[key].newValue })[key];
    }
    if ('tessMode' in changes) settings.tessMode = sanitizeSettings({ tessMode: changes.tessMode.newValue }).tessMode;
    if ('dutMode' in changes) settings.dutMode = sanitizeSettings({ dutMode: changes.dutMode.newValue }).dutMode;
    if ('dororongMode' in changes) settings.dororongMode = changes.dororongMode.newValue === true;
    if ('preserveLoopYield' in changes) settings.preserveLoopYield = changes.preserveLoopYield.newValue === true;
    if ('axolotlMode' in changes) settings.axolotlMode = changes.axolotlMode.newValue === true;
    if ('diagnostics' in changes) settings.diagnostics = changes.diagnostics.newValue === true;
    if ('volume' in changes) settings.volume = Math.max(0,
        Math.min(100, Math.round(Number(changes.volume.newValue ?? 100))));
    // Sync appearance only for storage events that actually changed it.
    const { themeMode, themePalette, ...update } = settings;
    for (const key of appearanceChanges) update[key] = settings[key];
    // Keep remount snapshots in step with the stored settings too.
    for (const item of held) if (item.host) item.host.dataset.eniwanvmSettings = JSON.stringify(settings);
    // 속도 설정은 돌고 있는 작품에 그대로 먹인다 — 다시 불러올 필요가 없다.
    post({ __eniwanvm: 'settings', settings: update });
    if ('dorongiReleaseRead' in changes) post({ __eniwanvm:'release-state', version:String(changes.dorongiReleaseRead.newValue || '') });

    if ('enabled' in changes) {
        enabled = changes.enabled.newValue !== false;
        settings.enabled = enabled;
        // Only an explicit global preference change overrides local choices.
        for (const item of held) delete item.localEnabled;
        if (!enabled) post({ __eniwanvm: 'unmount' });
        // 껐다 켠 작품은 "원본으로 보내기"를 눌렀던 것까지 함께 잊는다.
        if (enabled) for (const item of held) {
            item.released = false; item.captureNavigations = 0; item.capturedFrame = null;
        }
        applyAll();
    }
});

// ── 페이지 ↔ 확장 ────────────────────────────────────────────────────────

window.addEventListener('message', (event) => {
    if (event.origin !== location.origin) return;
    const data = event.data;
    if (event.source === window && data?.__tessvm === 'unmount') {
        // Respect a peer's own stop/disable rather than reviving a stale host.
        for (const item of held) item.parkedPeers = [];
        return;
    }
    if (!data || typeof data !== 'object' || typeof data.__eniwanvm !== 'string') return;

    // 원본 엔트리 iframe(`/iframe/*`) 하단 바의 Dorongi 토글에서 올라온 전환 요청.
    // 반드시 우리가 관리 중인 작품 iframe의 contentWindow에서 온 메시지만 허용한다.
    if (data.__eniwanvm === 'enable-dorongi' || data.__eniwanvm === 'native-toolbar-ready') {
        const item = held.find((h) => h.frame?.contentWindow === event.source)
            || (typeof data.id === 'string' ? held.find((h) => h.id === data.id && h.frame?.contentWindow === event.source) : null);
        if (!item) return;
        if (typeof data.id !== 'string' || data.id !== item.id
            || (!item.released && item.host?.dataset.eniwanvmState !== 'error')) return;
        if (data.__eniwanvm === 'native-toolbar-ready') syncNativeRow(item);
        else enableItem(item);
        return;
    }

    // 이 창 + 같은 출처만. 작품 페이지가 띄우는 iframe(`/iframe/*`)이나 다른 창에서
    // 올라오는 메시지는 여기서 끝난다.
    if (event.source !== window) return;

    if (data.__eniwanvm === 'release-read' && /^\d+(?:\.\d+){1,3}$/.test(String(data.version))) {
        void api.runtime.sendMessage({__eniwanvm:'release-read',version:String(data.version)}).catch(()=>{});
    }

    if (data.__eniwanvm === 'diagnostic') {
        if (data.build !== CONTENT_BUILD || typeof data.phase !== 'string' || data.phase.length > 40
            || typeof data.report !== 'string' || data.report.length > 4096) return;
        try {
            void api.runtime.sendMessage({ __eniwanvm: 'diagnostic',
                build: CONTENT_BUILD, phase: data.phase, report: data.report }).catch(() => {});
        } catch { /* Extension reloaded while an old tab is still open. */ }
        return;
    }

    // 페이지 쪽이 "이 작품은 못 옮긴다"고 판단했다 → 원본으로 돌려준다.
    if (data.__eniwanvm === 'fallback') {
        const item = held.find((h) => h.id === data.id);
        if (!item) return;
        if (data.requested !== true && item.explicitSwitch && item.frame.getAttribute('srcdoc') === INERT_DOCUMENT) {
            showSwitchFailure(item, data.reason);
            return;
        }
        item.explicitSwitch = false;
        item.released = true;
        item.fallbackReason = String(data.reason || '');
        // 이유는 띠에 **글자로만** 들어가지만(innerHTML이 아니다), 길이는 자른다 —
        // 수 MB짜리 문구가 화면을 덮어 되돌리기 버튼을 밀어내면 그것도 사고다.
        releaseItem(item, String(data.reason || '엔트리 원본으로 실행합니다').slice(0, 200));
    }
    if (data.__eniwanvm === 'settings-save') {
        for (const key of Object.keys(data.settings || {})) {
            if (key !== 'enabled' && Object.hasOwn(DEFAULTS, key)) changedSettings.add(key);
        }
        const next = sanitizeSettings({ ...settings, ...data.settings, enabled });
        settings = next;
        // Update the remount snapshot immediately, not only after storage's echo.
        for (const item of held) if (item.host) item.host.dataset.eniwanvmSettings = JSON.stringify(next);
        // Page-local runner selection is independent of the global power
        // switch. Echoing enabled here cancels localEnabled on storage change.
        const projectSettings = {};
        for (const key of Object.keys(data.settings || {})) {
            if (key !== 'enabled' && Object.hasOwn(next, key)) projectSettings[key] = next[key];
        }
        void api.storage.local.set(projectSettings);
    }
    if (data.__eniwanvm === 'version-check-ask' && typeof data.id === 'string') {
        void (async () => {
            try {
                const result = await api.runtime.sendMessage({ __eniwanvm: 'version-check' });
                post({ __eniwanvm: 'version-check-answer', id: data.id, result: result || { required: false } });
            } catch {
                post({ __eniwanvm: 'version-check-answer', id: data.id, result: { required: false } });
            }
        })();
    }
});

/**
 * 페이지 월드가 답한 실측값을 팝업에 넘기기 전에 모양을 맞춘다.
 *
 * 여기가 페이지 ↔ 확장의 경계다. 팝업은 받은 값을 바로 `toFixed(1)`·
 * `toLocaleString()`에 넣으므로, 페이지가 `{frameMs:"<script>"}`나 중첩 객체를
 * 밀어 넣으면 팝업이 터져 아무것도 안 보이게 된다(글자로만 쓰니 XSS는 아니다).
 * 숫자는 유한한 숫자로, 이름은 길이를 자른 글자로 바꿔서만 통과시킨다.
 */
function sanitizeStats(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const n = (value) => {
        const v = Number(value);
        return Number.isFinite(v) ? v : 0;
    };
    return {
        fps: n(raw.fps),
        rafHz: n(raw.rafHz),
        tickHz: n(raw.tickHz),
        contentUpdateHz: n(raw.contentUpdateHz),
        completedTickHz: n(raw.completedTickHz),
        frameMs: n(raw.frameMs),
        logicMs: n(raw.logicMs),
        renderMs: n(raw.renderMs),
        triangles: n(raw.triangles),
        drawCalls: n(raw.drawCalls),
        overruns: n(raw.overruns),
        tier: n(raw.tier),
        steps: n(raw.steps),
        name: typeof raw.name === 'string' ? raw.name.slice(0, 120) : '',
        running: raw.running === true,
        renderScale: n(raw.renderScale),
        backingWidth: n(raw.backingWidth),
        backingHeight: n(raw.backingHeight),
    };
}

/** 팝업이 "지금 뭐가 돌고 있나"를 물으면 페이지 월드에 물어다 준다. */
api.runtime.onMessage?.addListener((message, sender, sendResponse) => {
    // 우리 확장이 보낸 것만 받는다. 다른 확장이나 웹페이지가
    // `chrome.runtime.sendMessage(<우리 id>, …)`로 말을 걸 수 있다.
    if (sender?.id !== api.runtime.id) return false;
    if (message?.__eniwanvm === 'identity') {
        let toggleBuild = '';
        try {
            toggleBuild = held.find(item => item.released)?.nativeRow?.children[0]?.dataset.eniwanvmBuild || '';
        } catch { /* Native iframe may be navigating. */ }
        sendResponse({
            version: CONTENT_VERSION,
            build: CONTENT_BUILD,
            playerBuild: document.querySelector?.('.ev-player')?.dataset.eniwanvmBuild || '',
            toggleBuild,
            phase: held[0]?.frame.dataset.eniwanvmSwitch || 'native',
            fallbackReason: held[0]?.fallbackReason || '',
        });
        return false;
    }
    if (message?.__eniwanvm !== 'stats') return false;

    const id = `s${Date.now()}${Math.random()}`;
    let done = false;
    const finish = (value) => {
        if (done) return;
        done = true;
        window.removeEventListener('message', onReply);
        sendResponse(value);
    };
    const onReply = (event) => {
        if (event.source !== window || event.origin !== location.origin) return;
        const data = event.data;
        if (data?.__eniwanvm === 'stats-answer' && data.id === id) finish(sanitizeStats(data.stats));
    };
    window.addEventListener('message', onReply);
    post({ __eniwanvm: 'stats-ask', id });
    // 실행기가 아직 없거나(작품 페이지가 아님) 주입이 안 됐으면 답이 오지 않는다.
    setTimeout(() => finish(null), 400);
    return true;
});
