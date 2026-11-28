/** Remote release metadata is rendered as bounded text, never HTML/code. */
export function mountUpdateNotice(parent, info, runningVersion, onRead = version => window.postMessage({__eniwanvm:'release-read',version},location.origin)) {
    const stale = Boolean(info?.currentVersion && runningVersion && info.currentVersion !== runningVersion);
    if (!info?.unread && !stale && !info?.updateAvailable) return {dispose(){}};
    const doc=parent.ownerDocument || document;
    const node=(tag,cls,text)=>{const element=doc.createElement(tag);element.className=cls;if(text)element.textContent=text;return element;};
    const box=node('aside','ev-update-notice');
    const card=node('section','ev-update-card');card.hidden=false;card.setAttribute('aria-label','Dorongi 업데이트 내역');
    const heading=node('strong','',`Dorongi ${String(info.releaseVersion || info.latestVersion || info.currentVersion || '').slice(0,32)}`);
    const explanation=node('p','',info.updateAvailable?'새 버전이 있어요.\n아래 버튼을 눌러 Dorongi를 업데이트해 주세요.':stale?'현재 실행기에 최신 Dorongi가 적용되지 않았어요.\n아래 버튼에서 업데이트를 확인해 주세요.':'이번 버전의 변경 사항입니다.');
    const list=node('ul','');
    for(const text of (Array.isArray(info.releaseNotes)?info.releaseNotes:[]).slice(0,12)) if(typeof text==='string')list.append(node('li','',text.slice(0,300)));
    card.append(heading,explanation,list);
    const href=String(info.storeUrl || '');
    try {
        const url=new URL(href);
        if(url.protocol==='https:'&&['chromewebstore.google.com','addons.mozilla.org','microsoftedge.microsoft.com','github.com'].includes(url.hostname)) {
            const link=node('a','ev-update-link','업데이트하기');link.href=url.href;link.target='_blank';link.rel='noopener noreferrer';card.append(link);
        }
    } catch { /* No valid update destination supplied. */ }
    box.append(card);parent.append(box);
    // A read notification must not hide the update destination in this player.
    if(/^\d+(?:\.\d+){1,3}$/.test(String(info.releaseVersion)))onRead(info.releaseVersion);
    return {dismiss(){box.hidden=true;},dispose(){box.remove();}};
}
