/**
 * 팝업 — 활성화 스위치와 버전 연결 상태만 표시한다.
 *
 * 설정은 `chrome.storage.local`에 쓰기만 한다. 적용은 content script가
 * `storage.onChanged`로 받아서 하므로, 팝업이 탭을 직접 건드릴 일은 없다 —
 * 팝업이 닫혀 있는 동안에도 설정이 먹어야 하니 그쪽이 맞다.
 *
 * 실측값과 진단 기록은 이 작은 팝업에서 조회하지 않는다.
 */

import { POPUP_BUILD, describePageIdentity } from './identity.js';

const api = globalThis.browser ?? globalThis.chrome;

const DEFAULTS = { enabled: true };

const $ = (id) => document.getElementById(id);
const manifest = api.runtime.getManifest();
$('packageVersion').textContent = `v${manifest.version}`;
async function checkPageIdentity() {
    let timer;
    let page = null;
    try {
        const [tab] = await api.tabs.query({ active: true, currentWindow: true });
        if (tab?.id) page = await Promise.race([
            api.tabs.sendMessage(tab.id, { __eniwanvm: 'identity' }).catch(() => null),
            new Promise(resolve => { timer = setTimeout(() => resolve(null), 1000); }),
        ]);
    } catch { /* No receiver, wrong tab, or invalidated old content world. */ }
    finally { clearTimeout(timer); }
    const result = describePageIdentity(page, { version: manifest.version, build: POPUP_BUILD });
    $('buildStatus').textContent = result.text;
    $('buildStatus').classList.toggle('is-stale', result.stale !== false);
}
void checkPageIdentity();
void (async()=>{
    try {
        const info=await api.runtime.sendMessage({__eniwanvm:'version-check'});
        const box=$('updates');if(!box || (!info?.unread && !info?.updateAvailable))return;
        box.hidden=false;
        $('updateBubble').textContent=info.updateAvailable?'새 Dorongi 업데이트가 있어요':'업데이트 내용이 있어요';
        $('updateTitle').textContent=`Dorongi ${info.releaseVersion || info.latestVersion || ''}`;
        for(const line of (info.releaseNotes || []).slice(0,12)) {const li=document.createElement('li');li.textContent=String(line).slice(0,300);$('updateNotes').append(li);}
        try {
            const url=new URL(info.storeUrl);
            if(url.protocol==='https:'&&['chromewebstore.google.com','addons.mozilla.org','microsoftedge.microsoft.com','github.com'].includes(url.hostname)){$('updateLink').href=url.href;$('updateLink').hidden=false;}
        } catch {}
        $('updateBubble').onclick=()=>{
            const details=$('updateDetails');details.hidden=!details.hidden;
            $('updateBubble').setAttribute('aria-expanded',String(!details.hidden));
            if(!details.hidden)void api.runtime.sendMessage({__eniwanvm:'release-read',version:info.releaseVersion}).catch(()=>{});
        };
    } catch { /* Offline/old background: keep the existing popup functional. */ }
})();
const el = {
    dot: $('dot'),
    enabled: $('enabled'),
    pillText: $('pillText'),
};

let settings = { ...DEFAULTS };

// ── 설정 ─────────────────────────────────────────────────────────────────

function paintEnabled() {
    el.enabled.setAttribute('aria-checked', settings.enabled ? 'true' : 'false');
    el.pillText.textContent = settings.enabled ? '켜짐' : '꺼짐';
    el.dot.classList.toggle('is-off', !settings.enabled);
}

function paintSettings() {
    paintEnabled();
}

el.enabled.onclick = () => {
    settings.enabled = !settings.enabled;
    paintEnabled();
    void api.storage.local.set({ enabled: settings.enabled });
};

// ── 시작 ─────────────────────────────────────────────────────────────────

void api.storage.local.get(DEFAULTS).then((stored) => {
    settings = {
        enabled: stored.enabled !== false,
    };
    paintSettings();
});
