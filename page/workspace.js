/** Editor adapter: explicit snapshot execution, never a second editor/model. */
import { normalizeAppearance, normalizeTurboSetting, mountPlayer } from './player.js';
import { snapshotEntryProject } from './current-project.js';

// Page-world messages are not trusted extension commands. Keep the same
// bounded options as main.js before forwarding them to the editor player.
export function sanitizeWorkspaceSettings(source = {}) {
    const pick = (value, choices, fallback) => choices.includes(value) ? value : fallback;
    return {
        enabled: source.enabled === true,
        computeLevel: Math.max(0, Math.min(5, Math.round(Number(source.computeLevel) || 0))),
        turbo: normalizeTurboSetting(source.turbo),
        volume: Number.isFinite(Number(source.volume)) ? Math.max(0, Math.min(100, Number(source.volume))) : 100,
        force: source.force === true, boostMode: source.boostMode === true,
        dororongMode: source.dororongMode === true, preserveLoopYield: source.preserveLoopYield === true,
        axolotlMode: source.axolotlMode === true, diagnostics: source.diagnostics === true,
        deviceType: pick(source.deviceType, ['auto', 'desktop', 'tablet', 'mobile'], 'auto'),
        touchMode: pick(source.touchMode, ['auto', 'on', 'off'], 'auto'),
        renderMode: pick(source.renderMode, ['auto', '60', '120', 'max'], 'auto'),
        renderQuality: pick(source.renderQuality, ['auto', '1', '0.75', '0.5'], 'auto'),
        ...normalizeAppearance(source),
        tessMode: pick(source.tessMode, ['auto', 'on', 'off'], 'auto'),
        dutMode: pick(source.dutMode, ['auto', 'on', 'off'], 'auto'),
    };
}

export function createWorkspaceRunner(root, { mount = mountPlayer, snapshot = snapshotEntryProject } = {}) {
    const doc = root.document;
    let settings = { enabled: false }, stage, canvas, row, button, status, host, player;
    let dockObserver;
    let saved, generation = 0, busy = false, active = false;
    let editEvent, editListener, editTimer, dirty = false, updating = false;
    let sourceSignature;
    const signatureOf = ({ project, name }) => JSON.stringify([name, project], function (key, value) {
        if (key === 'interface' && this === project) return undefined;
        if (key === 'script' && typeof value === 'string') {
            try { return JSON.parse(value); } catch { return value; }
        }
        // Selecting an object can lay out its block chains and show the answer
        // monitor in the editor. Neither changes the program being run.
        if ((key === 'x' || key === 'y') && typeof this.type === 'string' && Array.isArray(this.params)) return undefined;
        if (key === 'visible' && this.variableType === 'answer') return undefined;
        return value;
    });
    const clearTimer = () => { if (editTimer) root.clearTimeout(editTimer); editTimer = null; };
    async function refresh() {
        editTimer = null;
        if (!active || busy || !player || updating || !dirty) return;
        dirty = false; updating = true;
        const token = generation;
        try {
            const source = snapshot(null, root);
            if (!source) throw new Error('편집 내용 갱신에 실패했습니다.');
            const signature = signatureOf(source);
            if (signature === sourceSignature) return;
            await player.updateSource(source);
            if (token === generation) {
                sourceSignature = signature;
                if (status) status.textContent = '편집 내용을 반영했습니다.';
            }
        } catch (error) {
            if (token === generation && status) status.textContent = String(error?.message || error).slice(0, 200);
        } finally {
            updating = false;
            if (dirty && active) scheduleRefresh();
        }
    }
    function scheduleRefresh() {
        dirty = true;
        clearTimer();
        if (active) editTimer = root.setTimeout(() => void refresh(), 250);
    }
    function bindEdits() {
        const next = root.Entry?.creationChangedEvent;
        if (next === editEvent) return;
        editListener?.destroy(); editListener = null; editEvent = next;
        if (typeof next?.attach === 'function') editListener = next.attach(null, scheduleRefresh);
    }
    const inEditor = () => /^\/ws(?:\/|$)/.test(root.location.pathname);
    const label = () => {
        if (button) {
            button.disabled = busy;
            const text = button.querySelector?.('.ev-control-label');
            if (text) text.textContent = active || busy ? 'Dorongi' : 'Entry';
            button.setAttribute('aria-checked', String(active || busy));
            button.setAttribute('aria-label', active ? '엔트리 원본 실행기로 전환' : 'Dorongi 고속 실행기로 전환');
            button.title = busy ? '작품 준비 중…' : active ? '끄면 원본 실행기로 돌아갑니다' : '켜면 현재 편집 내용을 Dorongi로 실행합니다';
        }
    };
    function leave() {
        clearTimer(); dirty = false;
        sourceSignature = undefined;
        generation++; busy = false; active = false;
        const previous = player; player = null;
        dockObserver?.disconnect(); dockObserver = null;
        try { previous?.dispose(); } finally {
            host?.remove(); host = null;
            if (saved) {
                canvas.style.visibility = saved.visibility;
                canvas.style.pointerEvents = saved.pointerEvents;
                stage.style.position = saved.position;
                saved = null;
            }
            label();
        }
    }
    function layout() {
        if (row && stage) row.style.width = `${stage.clientWidth}px`;
        if (!host || !canvas) return;
        Object.assign(host.style, {
            left: `${canvas.offsetLeft}px`, top: `${canvas.offsetTop}px`, right: 'auto', bottom: 'auto',
            width: `${canvas.clientWidth}px`, height: `${canvas.clientHeight}px`,
        });
    }
    async function enter() {
        if (!settings.enabled || !inEditor() || !canvas?.isConnected || active || busy) return;
        const token = ++generation;
        busy = true; label(); if (status) status.textContent = '';
        try {
            const engine = root.Entry?.engine;
            if (!engine) throw new Error('엔트리 편집기가 아직 준비되지 않았습니다.');
            // EntryJS engine.js:715 restores the editor's snapshots asynchronously.
            // Serialize AFTER it completes, so runtime values/clones do not leak in.
            if (engine.state !== 'stop') {
                if (typeof engine.toggleStop !== 'function') throw new Error('원본 실행을 먼저 정지해 주세요.');
                await engine.toggleStop();
            }
            if (token !== generation || !settings.enabled || !inEditor() || !canvas.isConnected) return;
            const source = snapshot(null, root);
            if (!source) throw new Error('현재 편집 중인 작품을 읽지 못했습니다.');
            sourceSignature = signatureOf(source);
            saved = { visibility: canvas.style.visibility, pointerEvents: canvas.style.pointerEvents, position: stage.style.position };
            if (!root.getComputedStyle || root.getComputedStyle(stage).position === 'static') stage.style.position = 'relative';
            host = doc.createElement('div'); host.className = 'ev-host ev-workspace-host';
            stage.append(host); layout();
            canvas.style.visibility = 'hidden'; canvas.style.pointerEvents = 'none';
            active = true;
            const next = mount(host, 'workspace-current', null, settings, (reason, options = {}) => {
                if (token !== generation) return;
                leave();
                if (status && !options.userRequested) status.textContent = String(reason || '원본으로 실행해 주세요.').slice(0, 200);
            }, source);
            if (token !== generation) next?.dispose();
            else {
                player = next;
                if (typeof root.ResizeObserver === 'function') {
                    dockObserver = new root.ResizeObserver(layout);
                    dockObserver.observe(canvas);
                }
                layout();
                if (dirty) scheduleRefresh();
            }
        } catch (error) {
            if (token === generation) { leave(); if (status) status.textContent = String(error?.message || error).slice(0, 200); }
        } finally {
            if (token === generation) { busy = false; label(); }
        }
    }
    // Clicking an original engine button hands control back before Entry's handler.
    const onNativeControl = event => {
        if (active && event.target?.closest?.('button') && !host?.contains(event.target)) leave();
    };
    function detach() {
        leave(); stage?.removeEventListener('click', onNativeControl, true);
        editListener?.destroy(); editListener = editEvent = null;
        row?.remove(); row = button = status = stage = canvas = null;
    }
    function scan() {
        const next = inEditor() && settings.enabled
            ? doc.querySelector('.entryEngineWorkspace_w canvas.entryCanvasWorkspace, .entryEngineWorkspace canvas#entryCanvas, canvas#entryCanvas.entryCanvasWorkspace') : null;
        if (next !== canvas || (stage && !stage.isConnected)) detach();
        if (!next) return;
        bindEdits();
        if (!canvas) {
            canvas = next; stage = next.parentElement;
            row = doc.createElement('div'); row.className = 'ev-workspace-row';
            button = doc.createElement('button'); button.type = 'button'; button.className = 'ev-engine-control ev-control-light ev-workspace-switch';
            button.setAttribute('role', 'switch');
            const text = doc.createElement('span'); text.className = 'ev-control-label'; text.textContent = 'Entry';
            const track = doc.createElement('span'); track.className = 'ev-control-track'; track.setAttribute('aria-hidden', 'true');
            button.append(text, track);
            button.onclick = () => active || busy ? leave() : void enter();
            status = doc.createElement('span'); status.setAttribute?.('role', 'status');
            row.append(status, button); stage.after(row);
            stage.addEventListener('click', onNativeControl, true); label();
        }
        if (active && root.Entry?.engine?.state !== 'stop') leave();
        layout();
    }
    return {
        scan, enter, leave,
        setSettings(next) {
            settings = sanitizeWorkspaceSettings({ ...settings, ...next });
            if (!settings.enabled) detach();
            scan();
            const live = { ...settings };
            for (const key of ['themeMode', 'themePalette']) {
                if (!Object.hasOwn(next, key)) delete live[key];
            }
            player?.setSettings(live);
        },
        stats() { return player?.stats() ?? null; },
        dispose: detach,
    };
}

// Separate ownership from project-page iframe hosts. No project-id attributes:
// main.js's iframe reconciler must never create/dispose this editor player.
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    const runner = createWorkspaceRunner(window);
    let timer = setInterval(() => runner.scan(), 250);
    window.addEventListener('message', event => {
        if (event.source !== window || event.origin !== location.origin) return;
        const data = event.data;
        if (data?.__eniwanvm === 'settings') { runner.setSettings(data.settings || {}); runner.scan(); }
        if (data?.__eniwanvm === 'unmount') runner.dispose();
        if (data?.__eniwanvm === 'local-ent' && /^\/ws(?:\/|$)/.test(location.pathname)) {
            // main.js owns archive capture. Do not decode it twice and revoke
            // the other reader's fresh Blob URLs.
            runner.leave();
        }
    });
    window.addEventListener('pagehide', () => { clearInterval(timer); runner.dispose(); });
    window.addEventListener('pageshow', event => { if (event.persisted) { timer = setInterval(() => runner.scan(), 250); runner.scan(); } });
}
