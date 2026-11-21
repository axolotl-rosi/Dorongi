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

async function checkVersion() {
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
                api.runtime.requestUpdateCheck(() => {});
            } catch {
                // 스토어 미배포/로컬 개발 환경에서는 무시
            }
        }

        return {
            required,
            currentVersion,
            minVersion,
            latestVersion,
            storeUrl: typeof data?.storeUrl === 'string' ? data.storeUrl : '',
            message: typeof data?.message === 'string' ? data.message : '',
        };
    } catch {
        // 네트워크 오류/방화벽 환경에서는 실행을 막지 않음
        return { required: false, currentVersion, error: 'network' };
    }
}

api.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (sender?.id !== api.runtime.id) return false;
    if (message?.__eniwanvm !== 'version-check') return false;

    (async () => {
        const result = await checkVersion();
        sendResponse(result);
    })();
    return true;
});
