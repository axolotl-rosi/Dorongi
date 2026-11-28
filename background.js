/**
 * Dorongi MV3 Background Service Worker
 *
 * 확장 프로그램의 최소 요구 버전(version.json)을 확인하여,
 * 구버전으로 실행할 때 첫 패널에서 실행을 잠그고 업데이트를 안내합니다.
 */

const api = globalThis.browser ?? globalThis.chrome;

/**
 * 최신/최소 요구 버전 JSON 주소.
 * GitHub 저장소 등에 아래 형식의 JSON 파일을 올린 뒤 주소를 입력하세요:
 * {
 *   "minVersion": "5.10.5",
 *   "latestVersion": "5.10.5",
 *   "storeUrl": "https://chromewebstore.google.com/detail/...",
 *   "message": "중요한 호환성 수정이 포함되어 업데이트가 필요합니다."
 * }
 * 비워 두면('') 버전 검사를 건너뜁니다.
 */
const VERSION_CHECK_URL = 'https://raw.githubusercontent.com/axolotl-rosi/Dorongi/main/version.json';
const CHROME_STORE_URL = 'https://chromewebstore.google.com/detail/dorongi/chdjlpgncoecepgaficmgnkbkoejamhb?hl=ko';
const FIREFOX_STORE_URL = 'https://addons.mozilla.org/ko/firefox/addon/dorongi/';

/**
 * 시맨틱 버전 문자열(예: "5.10.4")을 비교합니다.
 * a < b 이면 -1, a > b 이면 1, 같으면 0
 */
function compareVersions(a, b) {
    const pa = String(a || '').split('.').map((n) => parseInt(n, 10) || 0);
    const pb = String(b || '').split('.').map((n) => parseInt(n, 10) || 0);
    const len = Math.max(pa.length, pb.length);
    for (let i = 0; i < len; i++) {
        const va = pa[i] ?? 0;
        const vb = pb[i] ?? 0;
        if (va < vb) return -1;
        if (va > vb) return 1;
    }
    return 0;
}

async function fetchVersionInfo() {
    const currentVersion = api.runtime.getManifest()?.version || '0.0.0';
    if (!VERSION_CHECK_URL) {
        return { required: false, currentVersion, configured: false };
    }

    try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 4000);
        const response = await fetch(VERSION_CHECK_URL, {
            cache: 'no-store',
            signal: controller.signal,
        }).finally(() => clearTimeout(timer));

        if (!response.ok) {
            return { required: false, currentVersion, error: `HTTP ${response.status}` };
        }
        const data = await response.json();
        const minVersion = typeof data?.minVersion === 'string' && data.minVersion.trim()
            ? data.minVersion.trim()
            : (typeof data?.latestVersion === 'string' ? data.latestVersion.trim() : '');
        const latestVersion = typeof data?.latestVersion === 'string' && data.latestVersion.trim()
            ? data.latestVersion.trim()
            : minVersion;

        const required = Boolean(minVersion && compareVersions(currentVersion, minVersion) < 0);

        if (required && typeof api.runtime.requestUpdateCheck === 'function') {
            try {
                // Firefox browser.* uses Promises and rejects in some local
                // installs. Modern Chromium also accepts the callback-free form.
                const pending = api.runtime.requestUpdateCheck();
                if (pending && typeof pending.catch === 'function') pending.catch(() => {});
            } catch {
                // 스토어 미배포/로컬 개발 환경에서는 무시
            }
        }

        return {
            required,
            currentVersion,
            minVersion,
            latestVersion,
            // A Chromium store link is not an update destination for Firefox.
            storeUrl: typeof api.runtime.getBrowserInfo === 'function'
                ? (typeof data?.firefoxStoreUrl === 'string' && data.firefoxStoreUrl ? data.firefoxStoreUrl : FIREFOX_STORE_URL)
                : (typeof data?.storeUrl === 'string' && data.storeUrl ? data.storeUrl : CHROME_STORE_URL),
            message: typeof data?.message === 'string' ? data.message : '',
            releaseVersion: /^\d+(?:\.\d+){1,3}$/.test(String(data?.releaseVersion || latestVersion)) ? String(data?.releaseVersion || latestVersion) : '',
            releaseNotes: Array.isArray(data?.releaseNotes) ? data.releaseNotes.filter(line=>typeof line==='string').slice(0,12).map(line=>line.slice(0,300)) : [],
        };
    } catch {
        // 네트워크 오류/방화벽 환경에서는 실행을 막지 않음
        return { required: false, currentVersion, error: 'network' };
    }
}

async function checkVersion() {
    const result = await fetchVersionInfo();
    const stored = await api.storage.local.get({dorongiReleaseRead:''}).catch(()=>({}));
    result.updateAvailable = Boolean(result.latestVersion && compareVersions(result.currentVersion,result.latestVersion)<0);
    result.unread = Boolean(result.releaseVersion && result.releaseNotes?.length
        && compareVersions(result.releaseVersion,result.currentVersion)>=0
        && stored.dorongiReleaseRead !== result.releaseVersion);
    try {
        const pending = api.action?.setBadgeText({text:result.unread?'!':''});
        pending?.catch?.(()=>{});
    } catch { /* Badges are optional on some platforms. */ }
    return result;
}

api.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (sender?.id !== api.runtime.id) return false;
    if (message?.__eniwanvm === 'release-read') {
        if (!/^\d+(?:\.\d+){1,3}$/.test(String(message.version))) return false;
        void (async()=>{
            try {
                await api.storage.local.set({dorongiReleaseRead:String(message.version)});
                await api.action?.setBadgeText({text:''});
                sendResponse({ok:true});
            } catch { sendResponse({ok:false}); }
        })();
        return true;
    }
    if (message?.__eniwanvm === 'diagnostic') {
        if (!Number.isInteger(sender.tab?.id) || typeof message.build !== 'string' || message.build.length > 64
            || typeof message.phase !== 'string' || message.phase.length > 40
            || typeof message.report !== 'string' || message.report.length > 4096) return false;
        const record = { tabId: sender.tab.id, at: Date.now(), build: message.build,
            phase: message.phase, report: message.report };
        void api.storage.session?.set({ dorongiLastDiagnostic: record }).catch(() => {});
        return false;
    }
    if (message?.__eniwanvm !== 'version-check') return false;

    (async () => {
        const result = await checkVersion();
        sendResponse(result);
    })();
    return true;
});
