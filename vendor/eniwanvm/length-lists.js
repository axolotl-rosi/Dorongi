/* 이 파일은 public/eniwanvm/length-lists.js의 사본입니다.
 * 직접 고치지 마세요 — 원본을 고치고 `node tools/build-extension.mjs`를 다시 돌리세요.
 * 두 벌이 갈라지면 대시보드와 확장이 서로 다른 VM으로 돌게 됩니다. */
/**
 * Some works encode numbers as lengths of long concatenated strings.
 * When all uses of a private list observe only lengths, store lengths directly.
 */
export function compactLengthLists(project) {
    const candidates = new Map();
    const aliases = new Map();
    const blocked = new Set();
    const concatWrites = new Set();
    const readDestinations = new Map();
    for (const variable of project.variables || []) {
        if (variable?.variableType !== 'list' || !variable.id) continue;
        const {id, name} = variable;
        if (variable.visible || variable.object || variable.isCloud || variable.isRealTime
            || !Array.isArray(variable.array)) continue;
        candidates.set(id, variable);
        if (name !== id) {
            if (!aliases.has(name)) aliases.set(name, []);
            aliases.get(name).push(id);
        }
    }
    if (candidates.size === 0) return project;

    const write = node => {
        if (node.type === 'add_value_to_list') return [node.params[1], 0, 1];
        if (node.type === 'change_value_list_index') return [node.params[0], 2, 0];
        return null;
    };
    const observe = (node, destination) => {
        if (Array.isArray(node)) {
            for (const value of node) observe(value, undefined);
            return;
        }
        if (typeof node === 'string') {
            if (candidates.has(node)) blocked.add(node);
            for (const id of aliases.get(node) || []) blocked.add(id);
            return;
        }
        if (!node || typeof node !== 'object') return;
        const {type, params = []} = node;
        if (!Array.isArray(params)) return;
        const listWrite = write(node);
        if (type === 'value_of_index_from_list' && destination !== undefined && candidates.has(params[1])) {
            const id = params[1];
            if (!readDestinations.has(id)) readDestinations.set(id, new Set());
            readDestinations.get(id).add(destination);
            params.forEach((value, index) => { if (index !== 1) observe(value, undefined); });
        } else if (type === 'length_of_string') {
            params.forEach((value, index) => observe(value, index === 1 ? null : undefined));
        } else if (type === 'combine_something' && destination !== undefined) {
            params.forEach((value, index) => observe(value, index === 1 || index === 3 ? destination : undefined));
        } else if (listWrite && candidates.has(listWrite[0])) {
            const [id, sourceIndex, listIndex] = listWrite;
            if (params[sourceIndex]?.type === 'combine_something') concatWrites.add(id);
            params.forEach((value, index) => { if (index !== listIndex) observe(value, index === sourceIndex ? id : undefined); });
        } else {
            for (const value of params) observe(value, undefined);
        }
        observe(node.statements, undefined);
    };
    for (const object of project.objects || []) observe(object.script);
    for (const fn of project.functions || []) observe(fn.content);

    const compact = new Set([...concatWrites].filter(id => !blocked.has(id) && readDestinations.has(id)));
    let changed;
    do {
        changed = false;
        for (const id of compact) {
            if ([...readDestinations.get(id)].some(dest => dest !== null && !compact.has(dest))) {
                compact.delete(id);
                changed = true;
            }
        }
    } while (changed);
    if (compact.size === 0) return project;

    const block = (type, params) => ({type, params, statements: []});
    const length = value => {
        if (value?.type === 'combine_something') {
            return block('calc_basic', [length(value.params[1]), 'PLUS', length(value.params[3])]);
        }
        if (value?.type === 'value_of_index_from_list' && compact.has(value.params[1])) {
            // Both tiers can read a list length directly as a number.
            return block('calc_basic', [rewrite(value), 'MULTI', block('number', [1])]);
        }
        return block('length_of_string', [null, rewrite(value)]);
    };
    const usesCompactText = node => {
        if (node?.type === 'value_of_index_from_list') return compact.has(node.params[1]);
        return node?.type === 'combine_something'
            && (usesCompactText(node.params[1]) || usesCompactText(node.params[3]));
    };
    function rewrite(node) {
        if (Array.isArray(node)) {
            const children = node.map(rewrite);
            return children.some((child, index) => child !== node[index]) ? children : node;
        }
        if (!node || typeof node !== 'object' || !Array.isArray(node.params)) return node;
        const {type, params} = node;
        const listWrite = write(node);
        if (type === 'length_of_string' && usesCompactText(params[1])) {
            return length(params[1]);
        }
        const inputs = compact.has(listWrite?.[0])
            ? params.map((value, index) => index === listWrite[1] ? length(value) : rewrite(value))
            : rewrite(params);
        const statements = rewrite(node.statements);
        return inputs === params && statements === node.statements ? node : {...node, params: inputs, statements};
    }

    return {
        ...project,
        variables: project.variables.map(variable => compact.has(variable.id)
            ? {...variable, array: (variable.array || []).map(item => {
                const value = typeof item === 'object' && item !== null ? item.data : item;
                return {data: String(value ?? '').length};
            })}
            : variable),
        objects: (project.objects || []).map(object => ({...object, script: rewrite(object.script)})),
        functions: (project.functions || []).map(fn => ({...fn, content: rewrite(fn.content)})),
    };
}

