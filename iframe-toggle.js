/**
 * 엔트리 원본 실행 iframe(`/iframe/*`) 내부에서 동작하는 경량 스크립트.
 *
 * 하단 중앙 좌표 표시와 부스트모드 박스를 덮지 않도록
 * 원본 entryEngine 툴바의 우측 하단에 배치하며,
 * 시작 화면과 같은 controls.css 버튼/스위치 규격을 사용합니다.
 */
(() => {
    const api = globalThis.browser ?? globalThis.chrome;
    const TOGGLE_BUILD = '20261128.text-play2';
    const ROOT_ID = 'ev-dorongi-iframe-toggle';
    const SWITCH_ID = 'DorongiModeSwitch';
    const STYLE_ID = 'ev-dorongi-iframe-style';
    const controlsUrl = api?.runtime?.getURL?.('controls.css')
        || new URL('controls.css', document.currentScript.src).href;

    let activeBox = null;
    let scheduled = false;

    function projectIdFromPath() {
        const match = /\/iframe\/([^/?#]+)/.exec(location.pathname);
        return match ? match[1] : null;
    }

    // Embedded players use an outer, in-flow row. No button may overlap Entry's
    // own boost/coordinate/fullscreen controls inside this iframe.
    if (window.parent && window.parent !== window) {
        document.documentElement.dataset.eniwanvmToggleBuild = TOGGLE_BUILD;
        window.parent.postMessage({ __eniwanvm: 'native-toolbar-ready', id: projectIdFromPath() }, location.origin);
        return;
    }

    function ensureStyle() {
        if (document.getElementById(STYLE_ID)) return;
        const style = document.createElement('style');
        style.id = STYLE_ID;
        const controls = document.createElement('link');
        controls.rel = 'stylesheet';
        controls.href = controlsUrl;
        style.textContent = `
            #${ROOT_ID} {
                position: absolute;
                right: 8px;
                bottom: 8px;
                z-index: 10;
            }
            @media (max-width: 420px) {
                #${ROOT_ID} .ev-control-label { display: none; }
            }
        `;
        (document.head || document.documentElement).append(controls, style);
    }

    function injectToggle(bar) {
        if (!(bar instanceof HTMLElement)) return;
        const existing = bar.querySelector(`#${ROOT_ID}`);
        if (existing) {
            activeBox = existing;
            return;
        }

        ensureStyle();
        if (getComputedStyle(bar).position === 'static') bar.style.position = 'relative';

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.id = ROOT_ID;
        btn.className = 'ev-engine-control';
        btn.dataset.eniwanvmBuild = TOGGLE_BUILD;
        btn.setAttribute('role', 'switch');
        btn.setAttribute('aria-checked', 'false');
        btn.setAttribute('aria-pressed', 'false');
        btn.setAttribute('aria-label', 'Dorongi 고속 실행기로 전환');
        btn.title = '켜면 Dorongi 고속 실행기로 전환합니다';

        const label = document.createElement('span');
        label.className = 'ev-control-label';
        label.textContent = 'Entry';

        const track = document.createElement('span');
        track.className = 'ev-control-track';
        track.id = SWITCH_ID;
        track.setAttribute('aria-hidden', 'true');

        btn.append(label, track);

        btn.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            if (btn.disabled) return;
            btn.disabled = true;
            btn.title = 'Dorongi로 전환하는 중…';
            btn.setAttribute('aria-checked', 'true');
            btn.setAttribute('aria-pressed', 'true');
            label.textContent = 'Dorongi';
            const id = projectIdFromPath();
            setTimeout(() => {
                if (!btn.isConnected) return;
                btn.disabled = false;
                btn.setAttribute('aria-checked', 'false');
                btn.setAttribute('aria-pressed', 'false');
                label.textContent = 'Entry';
                btn.title = '전환되지 않았다면 다시 눌러 주세요';
            }, 4000);
            try {
                if (window.parent && window.parent !== window) {
                    window.parent.postMessage({ __eniwanvm: 'enable-dorongi', id }, location.origin);
                } else {
                    void api?.storage?.local?.set({ enabled: true });
                }
            } catch {
                void api?.storage?.local?.set({ enabled: true });
            }
        });

        bar.prepend(btn);
        activeBox = btn;
    }

    function scan() {
        scheduled = false;
        if (activeBox?.isConnected) return;
        const engines = document.querySelectorAll('.entryEngine.entryEngineMinimize');
        const bars = engines.length ? engines : document.querySelectorAll('.canvasButton');
        for (const bar of bars) injectToggle(bar);
    }

    function scheduleScan() {
        if (activeBox?.isConnected || scheduled) return;
        scheduled = true;
        requestAnimationFrame(scan);
    }

    const observer = new MutationObserver(scheduleScan);
    observer.observe(document.documentElement, { childList: true, subtree: true });
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', scan, { once: true });
    } else {
        scan();
    }
})();
