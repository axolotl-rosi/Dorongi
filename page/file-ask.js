/** Exact, opt-in first-line protocol. Ordinary project questions stay literal. */
export function parseAskQuestion(value) {
    const text = String(value ?? '');
    const match = /^\[\[En@Ask:(file|text\+file)\]\]\r?\n/.exec(text);
    return match ? { mode: match[1], question: text.slice(match[0].length) }
        : { mode: 'text', question: text };
}
export const MAX_ASK_FILE_BYTES = 1024 * 1024;
export async function readAskFile(file) {
    if (!file || file.size > MAX_ASK_FILE_BYTES) throw new Error('1 MB 이하의 텍스트 파일 하나를 선택해 주세요.');
    const content = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
    if (content.includes('\0')) throw new Error('이미지·음원 대신 UTF-8 텍스트 파일을 선택해 주세요.');
    return content;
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
    const fileName = node('div', 'ev-ask-file-name', card); fileName.setAttribute('aria-live', 'polite');
    const error = node('div', 'ev-ask-error', card); error.setAttribute('role', 'alert');
    const actions = node('div', 'ev-ask-actions', card);
    const cancel = node('button', 'ev-ask-cancel', actions, '취소'); cancel.type = 'button';
    actions.append(submit);
    // Keep text, file and actions in a consistent reading/tab order.
    card.append(row, drop, picker, fileName, error, actions);
    let generation = 0, active = null, selected = null, reading = false;
    const valid = (state = active) => {
        const rt = getRuntime();
        return !!state && state === active && rt === state.rt && rt.vm === state.vm
            && state.vm.questions[0] === state.question && !!state.vm.rowAwaitAnswer[state.question?.row];
    };
    const hide = () => {
        generation++; active = null; selected = null; reading = false;
        picker.value = ''; input.value = ''; layer.hidden = true;
    };
    const refresh = () => { submit.disabled = reading || (active?.mode !== 'text' && selected === null); };
    const choose = async files => {
        const state = active, ticket = ++generation;
        if (!valid(state)) return;
        selected = null; error.textContent = ''; fileName.textContent = ''; reading = false;
        if (files.length !== 1) { error.textContent = '파일을 하나만 선택해 주세요.'; refresh(); return; }
        const file = files[0]; reading = true; fileName.textContent = '파일을 읽는 중…'; refresh();
        try {
            const content = await readAskFile(file);
            if (ticket !== generation || !valid(state)) return;
            selected = { file: content, fileName: file.name };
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
        if (!active.rt.running) { error.textContent = '이어하기를 누른 뒤 답변해 주세요.'; return; }
        if (!cancelled && (reading || (active.mode !== 'text' && selected === null))) return;
        const text = cancelled || active.mode === 'file' ? '' : input.value;
        const result = cancelled ? { status: 'cancelled', file: '', fileName: '' }
            : { status: 'submitted', file: selected?.file ?? '', fileName: selected?.fileName ?? '' };
        hide(); // A queued next question may be shown synchronously by onSubmit.
        onSubmit(text, result);
    };
    card.addEventListener('submit', e => { e.preventDefault(); e.stopPropagation(); finish(false); });
    cancel.addEventListener('click', () => finish(true));
    card.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(true); } });
    return {
        show(value) {
            hide();
            const rt = getRuntime(), parsed = parseAskQuestion(value);
            if (!rt?.vm?.questions[0]) return;
            active = { rt, vm: rt.vm, question: rt.vm.questions[0], mode: parsed.mode };
            question.textContent = parsed.question; error.textContent = ''; fileName.textContent = '';
            row.hidden = parsed.mode === 'file'; drop.hidden = parsed.mode === 'text'; hint.hidden = false;
            layer.hidden = false; refresh();
            const state = active;
            requestAnimationFrame(() => { if (valid(state)) (state.mode === 'file' ? drop : input).focus({ preventScroll: true }); });
        },
        sync() { if (active && !valid()) hide(); },
        hide,
        dispose: hide,
    };
}
