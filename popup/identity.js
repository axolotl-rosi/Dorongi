export const POPUP_BUILD = '20261128.text-play2';

export function describePageIdentity(page, installed) {
    const known = value => typeof value === 'string' && value.trim() !== '' && value !== 'unknown';
    if (!page || !known(page.build) || !known(page.version)
        || !known(installed?.build) || !known(installed?.version)) {
        return { stale: null, text: '작품 탭의 버전 정보를 확인하지 못했습니다. 탭을 새로고침한 뒤 다시 확인해 주세요.' };
    }
    const expectedPlayer = `${installed.version}+${installed.build}`;
    const stale = page.version !== installed.version || page.build !== installed.build
        || Boolean(page.playerBuild && page.playerBuild !== expectedPlayer)
        || Boolean(page.toggleBuild && page.toggleBuild !== installed.build);
    if (stale) return { stale: true, text: '확장과 작품 탭의 실행 정보가 일치하지 않습니다. 작품 탭을 새로고침한 뒤 다시 확인해 주세요.' };
    return { stale: false, text: page.playerBuild
        ? '설치 패키지와 페이지 실행기 버전이 일치합니다.'
        : '현재 페이지 코드가 최신입니다. 원본 실행 화면 또는 전환 대기 중입니다.' };
}
