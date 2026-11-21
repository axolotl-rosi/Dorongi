/** Presentation only: never cancel, remap or synthesize a project key event. */
export function isNumericInputTarget(target) {
    const input = target?.closest?.('input');
    return Boolean(input && (input.type === 'number' || /^(?:numeric|decimal)$/.test(input.inputMode || '')));
}

export function canShowNumpadNotice(root, event, playing) {
    if (root.ownerDocument.hidden) return false;
    // Numeric settings are usable before starting and while paused. Foreign
    // page form fields should not trigger this player's notice.
    if (isNumericInputTarget(event?.target)) return root.contains(event.target);
    return Boolean(playing);
}

export function needsNumpadNotice(event) {
    if (!event || event.repeat || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return false;
    const target = event.target;
    if (target?.isContentEditable || target?.closest?.('textarea, select')
        || (target?.closest?.('input') && !isNumericInputTarget(target))) return false;
    const code = event.code || '';
    const navigation = /^(?:End|ArrowDown|PageDown|ArrowLeft|Clear|ArrowRight|Home|ArrowUp|PageUp|Insert|Delete)$/.test(event.key || '');
    const numeric = /^[0-9.,]$/.test(event.key || '');
    return /^Numpad(?:[0-9]|Decimal)$/.test(code)
        || (!code && event.location === 3 && (numeric || navigation))
        || (!code && event.keyCode >= 96 && event.keyCode <= 105);
}

export function mountKeyboardToast(root, { now = () => performance.now(), durationMs = 4500, cooldownMs = 15000,
    isActive = () => true } = {}) {
    const document = root.ownerDocument;
    const toast = document.createElement('div');
    toast.className = 'ev-keyboard-toast';
    toast.hidden = true;
    // The notice must remain in view even if a page retains an older player.css.
    Object.assign(toast.style, {position:'absolute',right:'14px',bottom:'64px',zIndex:'10010',
        width:'310px',maxWidth:'calc(100% - 28px)',boxSizing:'border-box',padding:'13px 12px',
        borderRadius:'14px',border:'1px solid var(--ev-line, #304155)',background:'var(--ev-panel, #101b2a)',color:'var(--ev-text, #eef4fa)',
        boxShadow:'0 8px 24px #00000040',pointerEvents:'none',font:'12px/1.55 system-ui, sans-serif'});
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');
    toast.setAttribute('aria-atomic', 'true');
    const icon = document.createElement('span');
    icon.className = 'ev-keyboard-toast-icon';
    icon.textContent = '123';
    icon.setAttribute('aria-hidden', 'true');
    const content = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = '숫자패드 입력을 감지했어요';
    const message = document.createElement('span');
    message.textContent = '숫자패드는 상단 숫자키와 다르게 인식될 수 있어요. 작품에서 반응하지 않으면 상단 숫자키를 사용해 주세요.';
    content.append(title, message);
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'ev-keyboard-toast-close';
    close.style.pointerEvents = 'auto';
    close.setAttribute('aria-label', '알림 닫기');
    close.textContent = '×';
    toast.append(icon, content, close);
    root.append(toast);
    let disposed = false, lastShown = -Infinity, hideTimer = 0, finishTimer = 0, frame = 0;
    function hide() {
        clearTimeout(hideTimer);
        clearTimeout(finishTimer);
        cancelAnimationFrame(frame);
        toast.classList.remove('is-visible');
        toast.style.opacity = '0';
        finishTimer = setTimeout(() => { toast.hidden = true; }, 180);
    }
    close.addEventListener('click', hide);
    function reveal() {
        clearTimeout(hideTimer); clearTimeout(finishTimer); cancelAnimationFrame(frame);
        toast.hidden = false;
        // Do not make visibility depend on another rAF while a heavy game runs.
        toast.style.opacity = '1';
        frame = requestAnimationFrame(() => { if (!disposed) toast.classList.add('is-visible'); });
        hideTimer = setTimeout(hide, durationMs);
    }
    const notice = {
        preview() {
            if (disposed) return;
            title.textContent = '키보드 알림 표시 테스트';
            message.textContent = '이 알림이 보이면 표시 기능은 작동 중이에요. 숫자패드 안내는 작품 실행 중에 나타나요.';
            reveal();
        },
        onKeyDown(event) {
            if (disposed || !needsNumpadNotice(event)) return false;
            const timestamp = now();
            if (timestamp - lastShown < cooldownMs) return false;
            lastShown = timestamp;
            const numLockOff = typeof event.getModifierState === 'function' && event.getModifierState('NumLock') === false
                && /^(?:End|ArrowDown|PageDown|ArrowLeft|Clear|ArrowRight|Home|ArrowUp|PageUp|Insert|Delete)$/.test(event.key || '');
            title.textContent = numLockOff ? 'Num Lock을 확인해 주세요' : '숫자패드 입력을 감지했어요';
            message.textContent = numLockOff
                ? '숫자패드가 이동·페이지 이동 키로 입력되고 있어요. 숫자를 입력하려면 Num Lock을 켜주세요.'
                : '숫자패드는 상단 숫자키와 다르게 인식될 수 있어요. 작품에서 반응하지 않으면 상단 숫자키를 사용해 주세요.';
            reveal();
            return true;
        },
        dispose() {
            disposed = true;
            document.defaultView?.removeEventListener('keydown', onWindowKeyDown, true);
            clearTimeout(hideTimer); clearTimeout(finishTimer); cancelAnimationFrame(frame);
            close.removeEventListener('click', hide);
            toast.remove();
        },
    };
    // Presentation must not depend on stage focus, a vm object, or the game's
    // own key handler. Capture observes the original event without cancelling it.
    const onWindowKeyDown = event => { if (isActive(event)) notice.onKeyDown(event); };
    document.defaultView?.addEventListener('keydown', onWindowKeyDown, true);
    return notice;
}
