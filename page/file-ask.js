/** Exact, opt-in first-line protocol. Ordinary project questions stay literal. */
export function parseAskQuestion(value) {
    const text = String(value ?? '');
    const match = /^\[\[(?:D@-Ask|En@Ask):(file|text\+file)\]\]\r?\n/.exec(text);
    return match ? { mode: match[1], question: text.slice(match[0].length) }
        : { mode: 'text', question: text };
}
export const MAX_ASK_FILE_BYTES = 1024 * 1024;
const SUPPORTED_EXTENSIONS = ['.txt', '.md', '.log', '.json', '.csv', '.tsv', '.obj', '.mtl'];

export function detectAskFileType(name) {
    const extension = /\.[^.]+$/.exec(String(name).toLowerCase())?.[0];
    if (!SUPPORTED_EXTENSIONS.includes(extension)) return null;
    return extension === '.json' ? 'json' : 'text';
}

export async function readAskFile(file) {
    if (!file || file.size > MAX_ASK_FILE_BYTES) throw new Error('1 MB 이하의 텍스트 파일 하나를 선택해 주세요.');
    const content = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
    if (content.includes('\0')) throw new Error('이미지·음원 대신 UTF-8 텍스트 파일을 선택해 주세요.');
    return content;
}

export function validateAskFormat(content, format) {
    if (format !== 'json') return;
    try {
        JSON.parse(content);
    } catch {
        throw new SyntaxError('JSON 문법에 오류가 있어요. 내용을 확인한 뒤 다시 넣어 주세요.');
    }
}

/** Owns file reads, never the runtime. A stale read cannot submit to a new VM/question. */
export function mountFileAsk({ layer, card, question, input, row, submit, getRuntime, onSubmit }) {
    const node = (tag, cls, parent, text) => {
        const n = document.createElement(tag); n.className = cls;
        if (text) n.textContent = text; parent.append(n); return n;
    };
    card.setAttribute('role', 'dialog'); card.setAttribute('aria-label', '작품의 질문');
    input.setAttribute('aria-label', '대답');
    const drop = node('button', 'ev-ask-drop', card, '파일을 끌어 놓거나 눌러서 선택하세요');
    drop.type = 'button';
    const hint = node('span', 'ev-ask-file-hint', drop, 'UTF-8 텍스트 파일 · 최대 1 MB');
    const picker = node('input', 'ev-ask-file-input', card); picker.type = 'file'; picker.hidden = true;
    picker.accept = SUPPORTED_EXTENSIONS.join(',');
    const fileName = node('div', 'ev-ask-file-name', card); fileName.setAttribute('aria-live', 'polite');
    const error = node('div', 'ev-ask-error', card); error.setAttribute('role', 'alert');
    const heading = node('div', 'ev-ask-heading', card);
    heading.append(question);
    card.prepend(heading);
    const fold = node('button', 'ev-ask-fold', heading);
    const actions = node('div', 'ev-ask-actions', card);
    const cancel = node('button', 'ev-ask-cancel', actions, '취소'); cancel.type = 'button';
    actions.append(submit);
    const supported = node('p', 'ev-ask-supported', card, `지원 확장자 ${SUPPORTED_EXTENSIONS.join(' · ')}`);
    // Keep text, file and actions in a consistent reading/tab order.
    card.append(row, drop, picker, fileName, error, actions, supported);
    const reopen = node('button', 'ev-ask-reopen', layer);
    reopen.hidden = true;
    const svgNS = 'http://www.w3.org/2000/svg';
    const reopenLabel = '질문 다시 열기';
    for (const [button, label, iconClass, viewBox, pathData] of [
        [fold, '질문 접기', 'ev-chevron', '0 0 12 12', 'M2 4 Q1.5 3.5 2.5 3.5 L9.5 3.5 Q10.5 3.5 10 4.5 L6.5 8.5 Q6 9 5.5 8.5 Z'],
        [reopen, reopenLabel, 'ev-ask-message-icon', '0 0 24 24', 'M4 5.5h16v11H10l-4 3v-3H4z M8 10h8 M8 13h5'],
    ]) {
        const icon = document.createElementNS(svgNS, 'svg');
        icon.setAttribute('class', iconClass);
        icon.setAttribute('viewBox', viewBox);
        icon.setAttribute('aria-hidden', 'true');
        const path = document.createElementNS(svgNS, 'path');
        path.setAttribute('d', pathData);
        icon.append(path);
        button.type = 'button';
        button.title = label;
        button.setAttribute('aria-label', label);
        button.append(icon);
    }
    const badge = node('span', 'ev-ask-file-count', reopen);
    badge.hidden = true;
    badge.setAttribute('aria-hidden', 'true');
    let generation = 0, active = null, selected = null, reading = false;
    const valid = (state = active) => {
        const rt = getRuntime();
        return !!state && state === active && rt === state.rt && rt.vm === state.vm
            && state.vm.questions[0] === state.question && !!state.vm.rowAwaitAnswer[state.question?.row];
    };
    const setFolded = folded => {
        // Keep the icon mounted so opening can fade it out instead of display:none.
        reopen.hidden = false;
        reopen.inert = !folded;
        reopen.setAttribute('aria-hidden', String(!folded));
        if (folded) {
            // Both centers are in the ask layer's untransformed coordinates.
            const dx = reopen.offsetLeft + reopen.offsetWidth / 2 - card.offsetLeft - card.offsetWidth / 2;
            const dy = reopen.offsetTop + reopen.offsetHeight / 2 - card.offsetTop - card.offsetHeight / 2;
            card.style.setProperty('--ev-ask-fold-x', `${dx}px`);
            card.style.setProperty('--ev-ask-fold-y', `${dy}px`);
            card.style.setProperty('--ev-ask-fold-scale-x', reopen.offsetWidth / card.offsetWidth);
            card.style.setProperty('--ev-ask-fold-scale-y', reopen.offsetHeight / card.offsetHeight);
        }
        layer.classList.toggle('is-folded', folded);
        card.inert = folded;
    };
    const focusAnswer = () => (active.mode === 'file' ? drop : input).focus({ preventScroll: true });
    fold.addEventListener('click', () => {
        if (!valid() || !active.rt.running) return;
        layer.classList.add('has-fold-transition');
        setFolded(true);
        reopen.focus({ preventScroll: true });
    });
    reopen.addEventListener('click', () => {
        if (!valid() || !active.rt.running) return;
        setFolded(false);
        focusAnswer();
    });
    const hide = () => {
        generation++; active = null; selected = null; reading = false;
        picker.value = ''; input.value = ''; layer.hidden = true;
        setFolded(false);
        layer.classList.remove('has-fold-transition');
    };
    const refresh = () => {
        submit.disabled = reading || (active?.mode !== 'text' && !selected);
        const count = selected ? 1 : 0;
        const countLabel = count > 99 ? '99+' : String(count);
        badge.hidden = count === 0;
        badge.textContent = countLabel;
        reopen.setAttribute('aria-label', count > 0 ? `${reopenLabel} (첨부 파일 ${countLabel}개)` : reopenLabel);
    };
    const choose = async files => {
        const state = active, ticket = ++generation;
        if (!valid(state)) return;
        selected = null; error.textContent = ''; fileName.textContent = ''; reading = false;
        if (files.length !== 1) { error.textContent = '파일을 하나만 선택해 주세요.'; refresh(); return; }
        const file = files[0];
        const fileType = detectAskFileType(file.name);
        if (!fileType) {
            error.textContent = '지원하지 않는 파일 확장자예요. 아래 목록에서 지원 형식을 확인해 주세요.';
            refresh();
            return;
        }
        reading = true; fileName.textContent = '파일을 읽는 중…'; refresh();
        try {
            const content = await readAskFile(file);
            if (ticket !== generation || !valid(state)) return;
            validateAskFormat(content, fileType);
            selected = { file: content, fileName: file.name, fileType };
            fileName.textContent = file.name;
        } catch (e) {
            if (ticket !== generation || !valid(state)) return;
            fileName.textContent = '';
            error.textContent = e instanceof TypeError ? 'UTF-8 형식의 텍스트 파일을 선택해 주세요.' : (e.message || '파일을 읽지 못했어요. 다시 선택해 주세요.');
        } finally {
            if (ticket === generation && valid(state)) { reading = false; refresh(); }
        }
    };
    drop.addEventListener('click', () => { picker.value = ''; picker.click(); });
    picker.addEventListener('change', () => { if (picker.files.length) void choose([...picker.files]); });
    for (const type of ['dragenter', 'dragover', 'dragleave', 'drop']) drop.addEventListener(type, e => {
        e.preventDefault(); e.stopPropagation();
        drop.classList.toggle('is-dragging', type === 'dragenter' || type === 'dragover');
        if (type === 'drop') void choose([...e.dataTransfer.files]);
    });
    const finish = cancelled => {
        if (!valid()) { hide(); return; }
        if (card.inert) return;
        if (!active.rt.running) { error.textContent = '이어하기를 누른 뒤 답변해 주세요.'; return; }
        if (!cancelled && submit.disabled) return;
        const text = cancelled || active.mode === 'file' ? '' : input.value;
        const result = cancelled ? { status: 'cancelled', file: '', fileName: '', fileType: '' }
            : { status: 'submitted', file: selected?.file ?? '', fileName: selected?.fileName ?? '',
                fileType: selected?.fileType ?? '' };
        hide(); // A queued next question may be shown synchronously by onSubmit.
        onSubmit(text, result);
    };
    card.addEventListener('submit', e => { e.preventDefault(); e.stopPropagation(); finish(false); });
    cancel.addEventListener('click', () => finish(true));
    card.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(true); } });
    return {
        show(value) {
            if (valid()) return;
            hide();
            const rt = getRuntime(), parsed = parseAskQuestion(value);
            if (!rt?.vm?.questions[0]) return;
            active = { rt, vm: rt.vm, question: rt.vm.questions[0], mode: parsed.mode };
            question.textContent = parsed.question; error.textContent = ''; fileName.textContent = '';
            supported.hidden = parsed.mode === 'text';
            row.hidden = parsed.mode === 'file'; drop.hidden = parsed.mode === 'text'; hint.hidden = false;
            layer.hidden = false; refresh();
            const state = active;
            requestAnimationFrame(() => { if (valid(state) && !card.inert && state.rt.running) focusAnswer(); });
        },
        sync() { if (active && !valid()) hide(); },
        hide,
        dispose: hide,
    };
}
