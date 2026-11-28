/* 이 파일은 public/eniwanvm/structured-native.js의 사본입니다.
 * 직접 고치지 마세요 — 원본을 고치고 `node tools/build-extension.mjs`를 다시 돌리세요.
 * 두 벌이 갈라지면 대시보드와 확장이 서로 다른 VM으로 돌게 됩니다. */
/**
 * Structured custom-function compiler for Dorongi's native tier.
 *
 * This compiler accepts a deliberately narrow Entry AST subset. Unlike a
 * bytecode pc/switch loop, its output contains ordinary JS if statements and
 * direct recursion, which V8 can optimise as a normal program. Returning null
 * is the normal fallback for any block whose semantics are not proven here.
 */

import {
    UN_NEG, UN_ABS, UN_FLOOR, UN_CEIL, UN_ROUND, UN_SQRT,
    UN_SIN, UN_COS, UN_TAN, UN_ASIN, UN_ACOS, UN_ATAN, UN_LN, UN_LOG,
    UN_SQUARE, UN_FACTORIAL, UN_FRAC,
    ENT_X, ENT_Y, ENT_ROTATION, ENT_DIRECTION, ENT_SIZE,
    ENT_PICTURE_INDEX, ENT_PICTURE_NAME,
} from './isa.js';

const isBlock = (value) => value && typeof value === 'object' && typeof value.type === 'string';
const js = (value) => JSON.stringify(value);
// Removed from the synchronous source and expanded to a generator yield in the
// resumable variant. A comment marker cannot collide with Entry data literals
// because those are JSON-escaped strings inside expressions.
const SAFEPOINT = '/*__DORONGI_NATIVE_SAFEPOINT__*/';

// DutScript emits this unsupported reporter as a literal capability marker.
// Only the exact constant probe is special: actual RGB color math stays intact.
export function isDutBlackHexProbe(node) {
    if (node?.type !== 'boolean_basic_operator' || !['EQUAL', 'NOT_EQUAL'].includes(node.params?.[1])) return false;
    const value = n => n && typeof n === 'object'
        ? (['number', 'positive_number', 'text', 'color'].includes(n.type) ? n.params?.[0] : undefined) : n;
    return [0, 2].some(i => {
        const rgb = node.params[i];
        return rgb?.type === 'change_rgb_to_hex' && rgb.params?.length >= 3
            && rgb.params.slice(0, 3).every(n => value(n) !== undefined && Number(value(n)) === 0)
            && value(node.params[2 - i]) === '#000000';
    });
}

const unaryOperations = new Map([
    ['negative', UN_NEG], ['abs', UN_ABS], ['floor', UN_FLOOR],
    ['ceil', UN_CEIL], ['round', UN_ROUND], ['root', UN_SQRT], ['sqrt', UN_SQRT],
    ['sin', UN_SIN], ['cos', UN_COS], ['tan', UN_TAN],
    ['asin', UN_ASIN], ['acos', UN_ACOS], ['atan', UN_ATAN],
    ['asin_radian', UN_ASIN], ['acos_radian', UN_ACOS], ['atan_radian', UN_ATAN],
    ['ln', UN_LN], ['log', UN_LOG], ['square', UN_SQUARE],
    ['factorial', UN_FACTORIAL], ['fraction', UN_FRAC], ['unnatural', UN_FRAC],
]);

const entityProperties = new Map([
    ['x', ENT_X], ['y', ENT_Y], ['rotation', ENT_ROTATION],
    ['direction', ENT_DIRECTION], ['size', ENT_SIZE],
    ['picture_index', ENT_PICTURE_INDEX], ['picture_name', ENT_PICTURE_NAME],
]);

function findHead(fn) {
    for (const thread of fn.content || []) {
        for (const block of thread || []) {
            if (isBlock(block) && block.type.startsWith('function_create')) return block;
        }
    }
    return null;
}

function literal(value) {
    if (value === null || value === undefined) return '0';
    if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '0';
    if (typeof value !== 'string') return null;
    // Match Entry's primitive field blocks: the field stays a string until a
    // numeric operator explicitly asks for numeric coercion.
    return js(value);
}

function isFastLoopTail(block) {
    if (!isBlock(block) || block.type !== 'wait_until_true') return false;
    const not = (block.params || []).find((item) => isBlock(item) && item.type === 'boolean_not');
    if (!not) return false;
    return (not.params || []).some((item) => isBlock(item) && item.type === 'continue_repeat');
}

/** A small, side-effect-free scalar leaf can be embedded in a numeric loop.
 * This is an AST proof, not a name/project heuristic. The ordinary compiler
 * still generates its parameter coercion and arithmetic semantics unchanged.
 */
function isImmediateWait(block) {
    if (!isBlock(block) || block.type !== 'wait_until_true') return false;
    const condition = block.params?.[0];
    return condition?.type === 'True'
        && (condition.params || []).every(value => value == null)
        && (condition.statements || []).every(body => !body?.length)
        && (block.params || []).slice(1).every(value => value == null)
        && (block.statements || []).every(body => !body?.length);
}

export function isInlineNumericLeaf(fn, meta) {
    const head = findHead(fn);
    if (!head || head.type !== 'function_create_value' || meta.arity > 8
        || (head.statements || []).slice(1).some(body => body?.length)) return false;
    // Preserve the existing one-argument scalar memo path for untyped values.
    if (meta.arity === 1 && !meta.params.every(id => /numberParam_/i.test(String(id)))) return false;
    const stmts = (head.statements?.[0] || []).filter(block => !isImmediateWait(block));
    let result = null;
    if (stmts.length === 0 && meta.locals.length === 0) {
        result = (head.params || []).at(-1);
    } else if (stmts.length === 1 && meta.locals.length <= 1) {
        const s0 = stmts[0];
        if (s0 && s0.type === 'set_func_variable') {
            const ret = (head.params || []).at(-1);
            if (ret?.type === 'get_func_variable' && ret.params?.[0] === s0.params?.[0]) {
                result = s0.params?.[1];
            }
        }
    }
    if (!result || !isBlock(result)) return false;
    const params = new Set(meta.params);
    let size = 0;
    const pure = node => {
        if (++size > 64) return false;
        if (!isBlock(node)) return node == null || typeof node === 'number' || typeof node === 'string';
        if (params.has(node.type)) return true;
        const p = node.params || [];
        if (['number', 'positive_number', 'text'].includes(node.type)) return pure(p[0]);
        if (node.type === 'calc_basic') return ['PLUS','MINUS','MULTI','DIVIDE'].includes(String(p[1])) && pure(p[0]) && pure(p[2]);
        if (node.type === 'calc_operation') return ['negative','abs','floor','ceil','round','root','sqrt','square'].includes(String(p[3])) && pure(p[1]);
        return false;
    };
    return pure(result);
}

/** Compact library-style kernel for a proven arithmetic value leaf.
 * Each argument is evaluated once. Only finite numeric arguments use the small
 * expression; strings/objects/NaN retain the original callable and coercions.
 */
/** Compact library-style kernel for a proven arithmetic value leaf.
 * Each argument is evaluated once. Only finite numeric arguments use the small
 * expression; strings/objects/NaN retain the original callable and coercions.
 */
export function compileNumericLeafKernel(fn, meta, index) {
  if (!isInlineNumericLeaf(fn, meta)) return null;
  const head = findHead(fn),
    body = (head.statements?.[0] || []).filter(b => !isImmediateWait(b));
  const assigned = body.length === 1;
  const result = assigned ? body[0].params?.[1] : head.params?.at(-1);
  if (!['calc_basic', 'calc_operation'].includes(result?.type)) return null;
  const params = new Map(meta.params.map((id, i) => [id, `a${i}`])),
    used = new Set();
  const emit = x => {
    if (!isBlock(x)) throw Error('non-expression');
    if (params.has(x.type)) {
      used.add(params.get(x.type));
      return params.get(x.type);
    }
    const p = x.params || [];
    if (['number', 'positive_number', 'text'].includes(x.type)) {
      if (typeof p[0] !== 'number' && !(typeof p[0] === 'string' && /^-?\d+\.?\d*(?:[eE][+-]?\d+)?$/.test(p[0]))) throw Error('literal');
      const n = Number(p[0]);
      if (!Number.isFinite(n)) throw Error('literal');
      return Object.is(n, -0) ? '-0' : String(n);
    }
    if (x.type === 'calc_basic') {
      const a = emit(p[0]),
        b = emit(p[2]);
      switch (p[1]) {
        case 'PLUS':
          return `((${a})+(${b}))`;
        case 'MINUS':
          return `((${a})-(${b}))`;
        case 'MULTI':
          return `((${a})*(${b}))`;
        case 'DIVIDE':
          return `((a,b)=>b===0?0:a/b)(${a},${b})`;
        default:
          throw Error('operator');
      }
    }
    if (x.type === 'calc_operation') {
      const a = emit(p[1]);
      switch (String(p[3])) {
        case 'negative':
          return `(-(${a}))`;
        case 'abs':
          return `Math.abs(${a})`;
        case 'floor':
          return `Math.floor(${a})`;
        case 'ceil':
          return `Math.ceil(${a})`;
        case 'round':
          return `Math.round(${a})`;
        case 'root':
        case 'sqrt':
          return `((a)=>a<0?0:Math.sqrt(a))(${a})`;
        case 'square':
          return params.has(p[1]?.type) ? `((${a})*(${a}))` : `Math.pow(${a},2)`;
        default:
          throw Error('unary');
      }
    }
    throw Error('unsupported');
  };
  try {
    const names = [...params.values()],
      args = names.length ? ',' + names.join(',') : '';
    const value = emit(result);
    const guard = names.filter((a, i) => used.has(a) || /numberParam_/i.test(meta.params[i])).map(a => `typeof ${a}==='number'&&Number.isFinite(${a})`).join('&&') || 'true';
    return `function(v,e${args}){return (${guard})?${assigned ? `(${value}||0)` : value}:v._nativeCall${meta.arity}(${index},e${args});}`;
  } catch {
    return null;
  }
}

export function compileStructuredFunction(fn, meta, environment) {
    // OP_CALL's allocation-free native bridge has fixed arities 0..8.
    // Higher-arity Entry functions must remain on the ISA path until an
    // equally verified bridge exists; compiling them would silently drop the
    // ninth and later arguments.
    if (!meta || meta.arity > 16) { environment?.onFailure?.('native arity exceeds 16'); return null; }
    const head = findHead(fn);
    if (!head || !head.type.startsWith('function_create')) { environment?.onFailure?.('missing function definition'); return null; }
    const body = head.statements?.[0];
    if (head.type === 'function_create' && body?.length === 1 && body[0]?.type === `func_${fn.id}`) {
        // A tail-loop conversion here has no exit and bypasses OP_CALL's
        // finite depth guard. Keep it on ISA, including imported error probes.
        environment?.onFailure?.('unconditional self-recursion requires VM depth guard');
        return null;
    }
    const sampleQuota = meta.nativeSamplingQuota;
    const sampleCapture = sampleQuota && environment.globalVariable?.(sampleQuota.cursor)
        && environment.globalVariable?.(sampleQuota.limit)
        ? `v._nativeSampleDeadline(${environment.variable(sampleQuota.cursor)},${environment.variable(sampleQuota.limit)})` : '';
    const sampleInit = sampleCapture ? 'let _sampleDeadline=null;' : '';

    const isValueFunction = head.type === 'function_create_value';
    const localName = new Map();
    for (let i = 0; i < meta.arity; i += 1) localName.set(meta.params[i], `a${i}`);
    for (const [id, slot] of meta.localSlots) localName.set(id, `l${slot}`);
    const params = Array.from({ length: meta.arity }, (_, i) => `a${i}`);
    const numericParamNames = new Set();
    meta.params.forEach((id, index) => {
        if (/numberParam_/i.test(String(id))) numericParamNames.add(params[index]);
    });
    const typedNumericParamInit = [...numericParamNames]
        .map((name) => `${name}=typeof ${name}==='number'?(Number.isFinite(${name})?${name}:0):(Number.parseFloat(${name})||0);`)
        .join('');
    const coercedParams = new Set();
    const numericParamInit = () => typedNumericParamInit + [...coercedParams]
        .map(name => `const _num_${name}=typeof ${name}==='number'?(Number.isFinite(${name})?${name}:0):(Number.parseFloat(${name})||0);`).join('');
    const locals = () => meta.locals.filter(({slot}) => !constantLocalSlots.has(slot))
        .map(({slot, value}) => `let l${slot}=${literal(value) ?? '0'};`).join('');
    const typedQuotientNodes = new Set();
    const dependencies = new Set();
    const referencedLists = new Set();
    const numericReadLists = new Set();
    const writtenLists = new Set();
    const inlinedNumericFunctions = new Set();
    let numericMirrorGeneration = false;
    let numericKernelLists = [];

    let readsDirectGlobals = false;
    let usesTrig = false;
    let usesModQuot = false;
    const resolveList = (id) => {
        const slot = environment.list(id);
        if (slot !== null && slot !== undefined) referencedLists.add(slot);
        return slot;
    };
    let recursive = false;
    let extended = false;
    let nativeLoop = false;
    let loopSerial = 0;
    let resumableGeneration = false;
    let hasSelfInExpr = false;
    let hasNonTailSelf = false;
    const selfType = `func_${fn.id}`;
    const topReturn = isValueFunction ? (head.params || []).at(-1) : null;
    const tailReturnLocal = isBlock(topReturn) && topReturn.type === 'get_func_variable'
        && meta.localSlots.has(String(topReturn.params?.[0])) ? String(topReturn.params[0]) : null;
    const tailAssignments = new WeakSet();


    const checkExprSelf = (n) => {
        if (!n) return;
        if (Array.isArray(n)) { n.forEach(checkExprSelf); return; }
        if (n.type === selfType) hasSelfInExpr = true;
        if (n.params) n.params.forEach(checkExprSelf);
        if (n.statements) n.statements.forEach((st) => checkStmtListSelf(st, false));
    };

    const checkStmtListSelf = (stmts, isTail) => {
        if (!stmts || !stmts.length) return;
        for (let i = 0; i < stmts.length; i += 1) {
            const s = stmts[i];
            const isLast = (i === stmts.length - 1) && isTail;
            checkStmtSelf(s, isLast);
        }
    };

    const checkStmtSelf = (s, isTail) => {
        if (!s || !isBlock(s)) return;
        // Returning a local assigned by the final self call is a tail call:
        // result = self(args); return result. Never apply this to globals.
        if (isTail && tailReturnLocal && s.type === 'set_func_variable'
            && String(s.params?.[0]) === tailReturnLocal
            && isBlock(s.params?.[1]) && s.params[1].type === selfType) {
            tailAssignments.add(s);
            (s.params[1].params || []).forEach(checkExprSelf);
            return;
        }
        if (s.type === selfType) {
            if (!isTail || isValueFunction) hasNonTailSelf = true;
            if (s.params) s.params.forEach(checkExprSelf);
            return;
        }
        if (s.type === '_if') {
            if (s.params) checkExprSelf(s.params[0]);
            checkStmtListSelf(s.statements?.[0], isTail);
            return;
        }
        if (s.type === 'if_else') {
            if (s.params) checkExprSelf(s.params[0]);
            checkStmtListSelf(s.statements?.[0], isTail);
            checkStmtListSelf(s.statements?.[1], isTail);
            return;
        }
        if (s.type && s.type.startsWith('repeat')) {
            if (s.params) s.params.forEach(checkExprSelf);
            (s.statements || []).forEach((st) => checkStmtListSelf(st, false));
            return;
        }
        if (s.params) s.params.forEach(checkExprSelf);
        if (s.statements) s.statements.forEach((st) => checkStmtListSelf(st, false));
    };

    (head.statements || []).forEach((list, index, all) => checkStmtListSelf(list, index === all.length - 1));
    if (isValueFunction) checkExprSelf(topReturn);
    const canTco = (!isValueFunction || tailReturnLocal !== null) && !hasSelfInExpr && !hasNonTailSelf;

    const localNumericConstants = new Map();
    const constantLocalSlots = new Set();
    const constantSource = value => Object.is(value, -0) ? '(-0)' : String(value);
    const numericLiteral = (node) => {
        let value = node;
        let isText = false;
        while (isBlock(value) && [
            'number', 'positive_number', 'text', 'wildcard_string', 'wildcard_boolean', 'get_boolean_value',
        ].includes(value.type)) {
            if (value.type === 'text') isText = true;
            value = (value.params || [])[0];
        }
        if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '0';
        if (typeof value !== 'string') return null;
        const number = Number.parseFloat(value);
        if (Number.isFinite(number)) {
            if (isText && String(value).trim() !== String(number)) return null;
            return String(number);
        }
        return isText ? null : '0';
    };
    const directLocalName = (node) => {
        if (!isBlock(node)) return null;
        if (/Param_/.test(node.type)) return localName.get(node.type) || null;
        if (node.type === 'get_func_variable') return localName.get(String((node.params || [])[0])) || null;
        return null;
    };
    // Fold only a single, pure numeric assignment in the unconditional entry
    // prefix, with no earlier read. Scan the whole body for later writes,
    // including hidden parameter/branch writes. This is not algebraic
    // reassociation: every arithmetic operation keeps its original order.
    if (environment.localNumericConstants === true) {
        const writes = new Map(), reads = new Set();
        const scan = (node, visit) => {
            if (!isBlock(node)) return;
            visit(node);
            for (const child of node.params || []) scan(child, visit);
            for (const branch of node.statements || []) for (const child of branch || []) scan(child, visit);
        };
        for (const branch of head.statements || []) for (const node of branch || []) scan(node, block => {
            if (block.type === 'set_func_variable') {
                const id = String(block.params?.[0]); writes.set(id, (writes.get(id) || 0) + 1);
            }
        });
        const evaluate = node => {
            if (typeof node === 'number') return Number.isFinite(node) ? node : undefined;
            if (!isBlock(node)) return undefined;
            const p = node.params || [];
            if (node.type === 'get_func_variable') return localNumericConstants.get(String(p[0]));
            if (node.type !== 'calc_basic' || !['PLUS','MINUS','MULTI','DIVIDE'].includes(String(p[1]))) return undefined;
            const operand = value => {
                // Literal arithmetic and generic _fastDiv differ for infinity
                // and signed zero. Keep these exceptional inputs on the old path.
                let raw = value;
                while (isBlock(raw) && ['number','positive_number','text','wildcard_string','wildcard_boolean'].includes(raw.type))
                    raw = raw.params?.[0];
                const parsed = typeof raw === 'string' ? Number.parseFloat(raw) : raw;
                if ((typeof parsed === 'number' && (!Number.isFinite(parsed) || Object.is(parsed, -0)))) return undefined;
                // PLUS may concatenate an untyped string. Fold only operands
                // whose runtime values are already numbers, not numeric text.
                if (p[1] === 'PLUS') return evaluate(value);
                const fixed = numericLiteral(value);
                return fixed !== null ? Number(fixed) : evaluate(value);
            };
            const left = operand(p[0]), right = operand(p[2]);
            if (left === undefined || right === undefined || (p[1] === 'DIVIDE' && right === 0)) return undefined;
            const value = p[1] === 'PLUS' ? left + right : p[1] === 'MINUS' ? left - right
                : p[1] === 'MULTI' ? left * right : left / right;
            return Number.isFinite(value) && !Object.is(value, -0) ? value : undefined;
        };
        outer: for (const branch of head.statements || []) for (const block of branch || []) {
            if (block?.type !== 'set_func_variable') break outer;
            const id = String(block.params?.[0]);
            scan(block.params?.[1], node => { if (node.type === 'get_func_variable') reads.add(String(node.params?.[0])); });
            if (meta.localSlots.has(id) && !meta.params.includes(id)
                && localName.get(id) === `l${meta.localSlots.get(id)}`
                && writes.get(id) === 1 && !reads.has(id)) {
                const value = evaluate(block.params?.[1]);
                if (value !== undefined && !Object.is(value, -0)) {
                    localNumericConstants.set(id, value); constantLocalSlots.add(meta.localSlots.get(id));
                }
            }
        }
    }
    const numericLocalNames = new Set();
    const candidateLocals = new Map();
    for (const [id, slot] of meta.localSlots) {
        const local = meta.locals.find((l) => l.slot === slot);
        const val = local?.value;
        if (val === undefined || val === null || val === 0 || (typeof val === 'number' && Number.isFinite(val))) {
            candidateLocals.set(id, `l${slot}`);
        }
    }
    if (candidateLocals.size > 0) {
        const localAssignments = new Map();
        for (const id of candidateLocals.keys()) localAssignments.set(id, []);
        const collectAssignments = (block) => {
            if (!block || !isBlock(block)) return;
            if (block.type === 'set_func_variable') {
                const varId = String(block.params?.[0]);
                if (localAssignments.has(varId)) localAssignments.get(varId).push(block.params?.[1]);
            }
            for (const param of block.params || []) collectAssignments(param);
            for (const branch of block.statements || []) {
                if (Array.isArray(branch)) for (const child of branch) collectAssignments(child);
                else collectAssignments(branch);
            }
        };
        (head.statements || []).forEach((list) => (list || []).forEach(collectAssignments));
        let changed = true;
        while (changed) {
            changed = false;
            for (const [id, name] of candidateLocals) {
                const assigns = localAssignments.get(id) || [];
                const isNumericLocalNode = (n) => {
                    // Numeric-looking literals such as a saved text block
                    // with "1" may still be stored as strings in a local.
                    // Only use unguarded numeric reads for actual numbers.
                    let literalValue = n;
                    while (isBlock(literalValue) && ['number','positive_number','text','wildcard_string','wildcard_boolean'].includes(literalValue.type)) {
                        literalValue = literalValue.params?.[0];
                    }
                    if (typeof literalValue === 'number') return Number.isFinite(literalValue);
                    if (!isBlock(n)) return false;
                    const dName = directLocalName(n);
                    if (dName && (numericParamNames.has(dName) || [...candidateLocals.values()].includes(dName))) return true;
                    const p = n.params || [];
                    switch (n.type) {
                        case 'True': case 'true': case 'False': case 'false':
                        case 'calc_rand': case 'calc_operation': case 'quotient_and_mod':
                        case 'boolean_basic_operator': case 'boolean_and_or': case 'boolean_not':
                        case 'coordinate_mouse': case 'is_clicked': case 'is_press_some_key':
                        case 'get_project_timer_value': case 'get_date': case 'length_of_list':
                        case 'length_of_string': case 'index_of_string': case 'count_match_string':
                            return true;
                        case 'calc_basic': {
                            const op = String(p[1]);
                            if (op === 'MINUS' || op === 'MULTI' || op === 'DIVIDE') return true;
                            if (op === 'PLUS') return isNumericLocalNode(p[0]) && isNumericLocalNode(p[2]);
                            return false;
                        }
                        case 'calc_plus':
                            return isNumericLocalNode(p[0]) && isNumericLocalNode(p[2]);
                        case 'calc_minus': case 'calc_times': case 'calc_divide':
                            return true;
                        default:
                            return false;
                    }
                };
                if (!assigns.every(isNumericLocalNode)) {
                    candidateLocals.delete(id);
                    changed = true;
                }
            }
        }
        for (const name of candidateLocals.values()) numericLocalNames.add(name);
    }
    const writtenGlobalSlots = new Set();
    const readGlobalSlots = new Set();
    let hasNonInlinedCall = false;
    const scanGlobalsAndCalls = (block) => {
        if (!block || !isBlock(block)) return;
        if (block.type === 'set_variable' || block.type === 'change_variable') {
            const slot = environment.variable(block.params?.[0]);
            if (slot !== null && slot !== undefined && environment.globalVariable?.(block.params?.[0]) === true) {
                writtenGlobalSlots.add(slot);
            }
        } else if (block.type === 'get_variable') {
            const slot = environment.variable(block.params?.[0]);
            if (slot !== null && slot !== undefined && environment.globalVariable?.(block.params?.[0]) === true) {
                readGlobalSlots.add(slot);
            }
        } else if (block.type.startsWith('func_')) {
            const id = block.type.slice(5);
            if (id !== fn.id) {
                const target = environment.function(id);
                if (target?.effectsKnown) {
                    for (const variable of target.writes || []) {
                        const slot = environment.variable(variable);
                        if (slot !== null && slot !== undefined) writtenGlobalSlots.add(slot);
                    }
                } else {
                    hasNonInlinedCall = true;
                }
                // Keep invariant hoisting local to inlineable calls. Effect summaries
                // still invalidate writes, but do not enlarge caches across complex
                // generator calls whose resume/refresh cost can outweigh the reads.
                if (!target?.boundedInline && !target?.scalarInline) hasNonInlinedCall = true;
            }
        }
        for (const param of block.params || []) scanGlobalsAndCalls(param);
        for (const branch of block.statements || []) {
            if (Array.isArray(branch)) for (const child of branch) scanGlobalsAndCalls(child);
            else scanGlobalsAndCalls(branch);
        }
    };
    (head.statements || []).forEach((list) => (list || []).forEach(scanGlobalsAndCalls));
    const invariantGlobalSlots = new Set();
    if (!hasNonInlinedCall) {
        for (const slot of readGlobalSlots) {
            if (!writtenGlobalSlots.has(slot)) invariantGlobalSlots.add(slot);
        }
    }
    if (invariantGlobalSlots.size > 0) readsDirectGlobals = true;

    const numericExpressionMemo = new WeakMap();
    let commonAliases = new WeakMap();
    let commonSerial = 0;
    let resumptionSerial = 0;
    const resumptionResults = new Set();
    const sharedPatterns = new Set();
    let isNumericExpression;
    const computeNumericExpression = (node) => {
        if (numericLiteral(node) !== null) return true;
        const name = directLocalName(node);
        if (name && (numericParamNames.has(name) || numericLocalNames.has(name))) return true;
        if (!isBlock(node)) return false;
        const p = node.params || [];
        switch (node.type) {
            case 'True': case 'true': case 'False': case 'false':
            case 'calc_rand': case 'calc_operation': case 'quotient_and_mod':
            case 'boolean_basic_operator': case 'boolean_and_or': case 'boolean_not':
            case 'coordinate_mouse': case 'is_clicked': case 'is_press_some_key':
            case 'get_project_timer_value': case 'get_date': case 'length_of_list':
            case 'length_of_string': case 'index_of_string': case 'count_match_string':
                return true;
            // Lists are heterogeneous and mutable. A numeric consumer still
            // uses numeric()'s fast list view, but copying a value must keep
            // text, colours, CSV data and empty strings intact.
            case 'value_of_index_from_list':
                return false;
            case 'calc_basic': {
                const op = String(p[1]);
                if (op === 'MINUS' || op === 'MULTI' || op === 'DIVIDE') return true;
                if (op === 'PLUS') return isNumericExpression(p[0]) && isNumericExpression(p[2]);
                return false;
            }
            case 'calc_plus':
                return isNumericExpression(p[0]) && isNumericExpression(p[2]);
            case 'calc_minus': case 'calc_times': case 'calc_divide':
                return true;
            default:
                if (node.type.startsWith('func_')) {
                    const target = environment.function(node.type.slice(5));
                    if (target?.fusedKernel) return true;
                }
                return false;
        }
    };
    isNumericExpression = (node) => {
        if (!node || typeof node !== 'object') return computeNumericExpression(node);
        if (numericExpressionMemo.has(node)) return numericExpressionMemo.get(node);
        // Put a conservative sentinel in first so malformed cyclic editor data
        // cannot recurse forever. Normal Entry expression trees are acyclic.
        numericExpressionMemo.set(node, false);
        const result = computeNumericExpression(node);
        numericExpressionMemo.set(node, result);
        return result;
    };
    // Stronger than legacy arithmetic inference: raw numeric strings do not
    // prove a JS number. Only specialized helpers and guarded additions consume this fact.
    const actualNumericNames = new Set();
    if (environment.typedNumericHelpers === true) {
        for (const name of numericParamNames) actualNumericNames.add(name);
        const initial = new Map(meta.locals.map(local => [local.slot,local.value]));
        for (const [id,slot] of meta.localSlots) if(typeof initial.get(slot)==='number')
            actualNumericNames.add(localName.get(id));
    }
    const actualNumber = node => {
        if(typeof node==='number')return true;
        const name=directLocalName(node);if(name)return actualNumericNames.has(name)
            ||(node?.type==='get_func_variable'&&localNumericConstants.has(String(node.params?.[0])));
        if(!isBlock(node))return false;
        const p=node.params||[];
        if(['number','positive_number','text','wildcard_string','wildcard_boolean'].includes(node.type))return actualNumber(p[0]);
        if(['True','False','true','false','calc_operation','calc_rand','quotient_and_mod','boolean_basic_operator','boolean_and_or','boolean_not'].includes(node.type))return true;
        if(node.type==='calc_basic')return ['MINUS','MULTI','DIVIDE'].includes(p[1])
            ||(p[1]==='PLUS'&&actualNumber(p[0])&&actualNumber(p[2]));
        if(['calc_minus','calc_times','calc_divide'].includes(node.type))return true;
        return node.type==='calc_plus'&&actualNumber(p[0])&&actualNumber(p[2]);
    };
    if(environment.typedNumericHelpers===true) {
        const assignments=new Map([...actualNumericNames].map(name=>[name,[]]));
        const scan=node=>{if(!isBlock(node))return;
            if(node.type==='set_func_variable')assignments.get(localName.get(String(node.params?.[0])))?.push(node.params?.[1]);
            for(const p of node.params||[])scan(p);
            for(const branch of node.statements||[])for(const n of branch||[])scan(n);
        };
        for(const branch of head.statements||[])for(const n of branch||[])scan(n);
        let changed;do{changed=false;for(const name of actualNumericNames)if(!assignments.get(name).every(actualNumber)){
            actualNumericNames.delete(name);changed=true;
        }}while(changed);
    }
    const numeric = (node, rendered = null) => {
        if (node?.type === 'get_func_variable' && localNumericConstants.has(String(node.params?.[0])))
            return constantSource(localNumericConstants.get(String(node.params[0])));
        if (isBlock(node) && commonAliases.has(node)) return commonAliases.get(node);
        const fixed = numericLiteral(node);
        if (fixed !== null) return fixed;
        if (isBlock(node) && node.type === 'value_of_index_from_list') {
            const p = node.params || [];
            const slot = resolveList(p[1]);
            numericReadLists.add(slot);
            if (numericMirrorGeneration && !writtenLists.has(slot)) {
                const index = numeric(p[3]);
                return resumableGeneration
                    ? `(_n${slot}?(_n${slot}[Math.round(${index})-1]??0):_flng(_l${slot},${index}))`
                    : `(_n${slot}[Math.round(${index})-1]??0)`;
            }
            return `_flng(_l${slot},${numeric(p[3])})`;
        }
        if (isBlock(node) && node.type === 'get_variable') {
            const slot = environment.variable(node.params?.[0]);
            if (slot !== null && slot !== undefined && environment.globalVariable?.(node.params?.[0]) === true) {
                readsDirectGlobals = true;
                    if (invariantGlobalSlots.has(slot)) return `_ign${slot}`;
                return environment.globalCoercionCache !== false
                    ? `(_vt[${slot}]===1?(_gns[${slot}]===_vs[${slot}]?_gnv[${slot}]:v._nativeGlobalNumber(${slot})):_vn[${slot}])`
                    : `(_vt[${slot}]===1?(Number.parseFloat(_vs[${slot}])||0):_vn[${slot}])`;
            }
        }
        if (isNumericExpression(node)) return rendered ?? expression(node);
        const name = directLocalName(node);
        // Parameters and locals are the hottest operands in generated 3D
        // kernels. Keep Entry's parseFloat-or-zero rule, but expose the
        // overwhelmingly common numeric branch directly to V8 instead of
        // crossing the VM helper boundary millions of times per second.
        if (name && params.includes(name) && !numericParamNames.has(name)) {
            coercedParams.add(name);
            return `_num_${name}`;
        }
        if (name) return (numericParamNames.has(name) || numericLocalNames.has(name))
            ? name
            : `(typeof ${name}==='number'?(Number.isFinite(${name})?${name}:0):(Number.parseFloat(${name})||0))`;
        return `v._fastNumValue(${rendered ?? expression(node)})`;
    };

    const comparisonGlobalSlot = node => {
        if (environment.globalCoercionCache === false || node?.type !== 'get_variable'
            || environment.globalVariable?.(node.params?.[0]) !== true) return null;
        return environment.variable(node.params[0]);
    };
    const comparisonOperand = node => {
        const fixed = constantComparison(node);
        if (fixed !== null) {
            constantComparisons++;
            return fixed;
        }
        const slot = comparisonGlobalSlot(node);
        if (slot !== null && slot !== undefined) {
            readsDirectGlobals = true;
            return `(_vt[${slot}]===1?(_gcs[${slot}]===_vs[${slot}]?_gcv[${slot}]:v._nativeGlobalComparison(${slot})):_vn[${slot}])`;
        }
        // A numeric-looking text literal still emits a string in expression().
        // Compare conversion must run on the emitted value, never its inferred category.
        return `v._nativeComparisonValue(${expression(node)})`;
    };
    let taggedOperations = 0, constantComparisons = 0;
    const taggedNumber = node => {
        if (environment.taggedArithmetic === false || node?.type !== 'get_variable'
            || environment.globalVariable?.(node.params?.[0]) !== true) return null;
        const slot = environment.variable(node.params[0]);
        if (slot === null || slot === undefined) return null;
        return invariantGlobalSlots.has(slot)
            ? { guard: `typeof _igv${slot}==='number'`, value: `_igv${slot}` }
            : { guard: `_vt[${slot}]===0`, value: `_vn[${slot}]` };
    };
    const addition = (left, right, leftNode, rightNode) => {
        const fallback = `v._fastAdd(${left},${right})`;
        const known = (node,value) => environment.typedNumericHelpers === true
            && directLocalName(node) && actualNumber(node) ? {guard:'true',value} : taggedNumber(node);
        const x = known(leftNode,left), y = known(rightNode,right);
        if (!x || !y) return fallback;
        taggedOperations++;
        return `((${x.guard})&&(${y.guard})?${x.value}+${y.value}:${fallback})`;
    };
    const additionConstant = (left, node, number) => {
        if (environment.typedNumericHelpers === true && directLocalName(node) && actualNumber(node))
            return `(${left}+${number})`;
        const tagged = taggedNumber(node);
        if (!tagged) return `(typeof ${left}==='number'?${left}+${number}:v._fastAdd(${left},${number}))`;
        taggedOperations++;
        return `(${tagged.guard}?${tagged.value}+${number}:v._fastAdd(${left},${number}))`;
    };
    const constantComparison = node => {
        if (environment.constantComparisons === false) return null;
        let value = node;
        while (isBlock(value) && ['number','positive_number','text','wildcard_string','wildcard_boolean'].includes(value.type)) value=value.params?.[0];
        let source = literal(value);
        if (isBlock(value) && ['True','true','False','false'].includes(value.type)) source=['True','true'].includes(value.type)?'1':'0';
        if (source === null) return null;
        const raw = JSON.parse(source);
        const converted = typeof raw==='string' && raw.length && !Number.isNaN(Number(raw)) ? Number(raw) : raw;
        if (typeof converted==='number') {
            if (converted===Infinity) return 'Infinity';
            if (converted===-Infinity) return '(-Infinity)';
            if (Object.is(converted,-0)) return '(-0)';
        }
        return js(converted);
    };
    const functionCall = (node, isTailStmt = false) => {
        const id = node.type.slice(5);
        if (id === fn.id) {
            recursive = true;
            const args = Array.from({ length: meta.arity }, (_, i) => expression((node.params || [])[i] ?? 0));
            if (canTco && isTailStmt) {
                nativeLoop = true;
                const tempAssigns = args.map((arg, i) => `let _t${i}=${arg};`).join('');
                const paramAssigns = params.map((p, i) => `${p}=_t${i};`).join('');
                return `${tempAssigns}${paramAssigns}continue __tco;`;
            }
            if (resumableGeneration) {
                return `(yield* self(v,e,d+1,${args.join(',')}))`;
            }
            return `self(v,e,d+1,${args.join(',')})`;
        }
        extended = true;
        const target = environment.function(id);
        if (!target || target.arity > 16) throw new Error('unknown native callee');
        const args = Array.from({ length: target.arity }, (_, i) => expression((node.params || [])[i] ?? 0));
        if (target.fusedKernel && !resumableGeneration) {
            return `${target.fusedKernel}(${args[0]})`;
        }
        if ((nativeLoop || (canTco && recursive)) && target.scalarInline) {
            // Numeric parameter coercion is preserved by the embedded function.
            // Numeric argument reads also allow list views in the enclosing loop.
            const numericArgs = Array.from({ length: target.arity }, (_, i) => {
                const argument = (node.params || [])[i] ?? 0;
                // Untyped Entry parameters may contain text. Let the emitted
                // callee apply its original numeric/concatenation semantics.
                return target.scalarTypedParameters === false ? expression(argument) : numeric(argument);
            });
            inlinedNumericFunctions.add(target.index);
            return `(${target.scalarInline})(v,e${numericArgs.length ? ',' + numericArgs.join(',') : ''})`;
        }
        dependencies.add(target.index);
        const suffix = args.length ? `,${args.join(',')}` : '';
        if (target.boundedInline) {
            inlinedNumericFunctions.add(target.index);
            return `(${target.boundedInline})(v,e${suffix})`;
        }
        if (resumableGeneration) {
            if (target.boundedWork > 0) {
                return `v._nativeCall${target.arity}(${target.index},e${suffix})`;
            }
            let call = `(yield* v._nativeResumeCall(${target.index},e,[${args.join(',')}]))`;
            if (target.samplingKernel) {
                // Certified input-free loop callees cannot be numeric islands
                // (those reject loops). Retain their generator checkpoints but
                // remove the extra bridge generator and argument array per ray.
                const callee = `_sampleCall${resumptionResults.size}`;
                resumptionResults.add(callee);
                call = `(${callee}=v._nativeCallee(${target.index}),${callee}?(${callee}.resumeFactory?(yield* ${callee}.resumeFactory(v,e${suffix})):${callee}.run(v,e${suffix})):0)`;
            } else if(environment.numericIslands!==false) {
                const serial=resumptionSerial++, argv=`_islandArgs${serial}`, value=`_islandValue${serial}`;
                resumptionResults.add(argv);resumptionResults.add(value);
                call=`(${argv}=[${args.join(',')}],${value}=v._nativeTryNumericIsland(${target.index},e,${argv}),${value}!==v.numericIslandFallback?${value}:(yield* v._nativeResumeCall(${target.index},e,${argv})))`;
            }
            const refresh = [...invariantGlobalSlots].map(slot => `_igv${slot}=(_vt[${slot}]===1?_vs[${slot}]:_vn[${slot}]),_ign${slot}=typeof _igv${slot}==='number'?_igv${slot}:(Number.parseFloat(_igv${slot})||0)`);
            for (const slot of numericKernelLists) {
                const guard = [...writtenLists].map(w => `_l${slot}!==_l${w}`).join('&&') || 'true';
                refresh.push(`_n${slot}=(${guard})?v._nativeNumericList(_l${slot},${slot}):null`);
            }
            if (!refresh.length) return call;
            const serial = resumptionSerial++, result = `_res${serial}`, epoch = `_epoch${serial}`;
            resumptionResults.add(result); resumptionResults.add(epoch);
            return `(${epoch}=v.nativeResumeEpoch||0,${result}=${call},(v.nativeResumeEpoch||0)!==${epoch}?(${refresh.join(',')}):0,${result})`;
        }
        return `v._nativeCall${target.arity}(${target.index},e${suffix})`;
    };

    const expression = (node) => {
        if (isBlock(node) && commonAliases.has(node)) return commonAliases.get(node);
        const direct = literal(node);
        if (direct !== null) return direct;
        if (!isBlock(node)) throw new Error('non-block expression');
        const p = node.params || [];
        if (/Param_/.test(node.type)) {
            const name = localName.get(node.type);
            if (!name) throw new Error('unknown parameter');
            return name;
        }
        switch (node.type) {
            case 'number': case 'text': return expression(p[0]);
            case 'positive_number': case 'wildcard_string': case 'wildcard_boolean':
                return expression(p[0]);
            case 'get_boolean_value': return `v._nativeBoolStr(${expression(p[0])})`;
            case 'True': case 'true': return '1';
            case 'False': case 'false': return '0';
            case 'color': case 'text_color': return js(p[0] === undefined ? '#000000' : String(p[0]));
            case 'get_func_variable': {
                if (localNumericConstants.has(String(p[0]))) return constantSource(localNumericConstants.get(String(p[0])));
                const name = localName.get(String(p[0]));
                if (!name) throw new Error('unknown local');
                return `(${name}||0)`;
            }
            case 'get_variable': {
                const slot = environment.variable(p[0]);
                if (slot === null) throw new Error('host variable');
                if (environment.globalVariable?.(p[0]) === true) {
                    readsDirectGlobals = true;

                    if (invariantGlobalSlots.has(slot)) return `_igv${slot}`;
                    return `(_vt[${slot}]===1?_vs[${slot}]:_vn[${slot}])`;
                }
                return `v._nativeGetVar(${slot},e)`;
            }
            case 'calc_basic': {
                const left = expression(p[0]), right = expression(p[2]);
                switch (String(p[1])) {
                case 'PLUS': {
                    if (isNumericExpression(p[0]) && isNumericExpression(p[2])) {
                        return `((${numeric(p[0], left)})+(${numeric(p[2], right)}))`;
                    }
                    const fixedRight = numericLiteral(p[2]);
                    if (fixedRight !== null) {
                        const numD = Number(fixedRight);
                        if (Number.isFinite(numD)) {
                            return additionConstant(left,p[0],numD);
                        }
                    }
                    return addition(left,right,p[0],p[2]);
                }
                    // Keep the right operand parenthesised. A negative literal
                    // used to produce `left--1`, which is invalid JavaScript
                    // (`--` is parsed as the decrement operator). One such
                    // syntax error made buildNativeFunctions discard the
                    // native tier for the entire project.
                case 'MINUS': return `(${numeric(p[0], left)}-(${numeric(p[2], right)}))`;
                case 'MULTI': return `((${numeric(p[0], left)})*(${numeric(p[2], right)}))`;
                case 'DIVIDE': {
                    const fixedRight = numericLiteral(p[2]);
                    const numD = fixedRight !== null ? Number(fixedRight) : null;
                    if (numD !== null && numD !== 0) {
                        return `((${numeric(p[0], left)})/${numD})`;
                    }
                    return `v._fastDiv(${left},${right})`;
                }
                    default: throw new Error('basic operator');
                }
            }
            case 'calc_plus': {
                const left = expression(p[0]), right = expression(p[2]);
                if (isNumericExpression(p[0]) && isNumericExpression(p[2])) {
                    return `((${numeric(p[0], left)})+(${numeric(p[2], right)}))`;
                }
                const fixedRight = numericLiteral(p[2]);
                if (fixedRight !== null) {
                    const numD = Number(fixedRight);
                    if (Number.isFinite(numD)) {
                        return additionConstant(left,p[0],numD);
                    }
                }
                return addition(left,right,p[0],p[2]);
            }
            case 'calc_minus': {
                const left = expression(p[0]), right = expression(p[2]);
                return `(${numeric(p[0], left)}-(${numeric(p[2], right)}))`;
            }
            case 'calc_times': {
                const left = expression(p[0]), right = expression(p[2]);
                return `((${numeric(p[0], left)})*(${numeric(p[2], right)}))`;
            }
            case 'calc_divide': {
                const fixedRight = numericLiteral(p[2]);
                const numD = fixedRight !== null ? Number(fixedRight) : null;
                if (numD !== null && numD !== 0) {
                    return `((${numeric(p[0])})/${numD})`;
                }
                return `v._fastDiv(${expression(p[0])},${expression(p[2])})`;
            }
            case 'calc_rand': {
                extended = true;
                const standard = p.length >= 4;
                const lo = expression(standard ? p[1] : p[0]);
                const hi = expression(standard ? p[3] : p[1]);
                return `v._nativeRand(${lo},${hi})`;
            }
            case 'change_rgb_to_hex': {
                extended = true;
                return `v._nativeRgbToHex(${expression(p[0])},${expression(p[1])},${expression(p[2])})`;
            }
            case 'change_hex_to_rgb': {
                extended = true;
                return `v._nativeHexToRgb(${expression(p[0])},${js(String(p[1] ?? 'r').toLowerCase())})`;
            }
            case 'calc_operation': {
                extended = true;
                const opStr = String(p[3] ?? '').toLowerCase();
                const operation = unaryOperations.get(opStr);
                if (operation === undefined) throw new Error('unary operation');
                const val = numeric(p[1]);
                const simple = directLocalName(p[1]) !== null || numericLiteral(p[1]) !== null;
                switch (operation) {
                    case UN_SQRT:
                        // Evaluate a compound operand exactly once.  Falling
                        // back to _nativeUnary here kept long nested numeric
                        // expressions (for example an exp approximation made
                        // from repeated square blocks) inside a VM-style
                        // helper dispatch even after structured compilation.
                        return simple
                            ? `((${val})<0?0:Math.sqrt(${val}))`
                            : `((n)=>n<0?0:Math.sqrt(n))(${val})`;
                    case UN_SQUARE:
                        // Math.pow evaluates its operand once and has the same
                        // numeric result as n*n for the finite/NaN/Infinity
                        // values produced by Entry's numeric coercion.
                        const _isIdent = /^\(?[a-zA-Z_$][a-zA-Z0-9_$]*(?:\|\|0)?\)?$/.test(val);
                        return _isIdent ? `((${val})*(${val}))` : `Math.pow(${val},2)`;
                    case UN_ABS: return `Math.abs(${val})`;
                    case UN_ROUND: return `Math.round(${val})`;
                    case UN_FLOOR: return `Math.floor(${val})`;
                    case UN_CEIL: return `Math.ceil(${val})`;
                    case UN_NEG: return `(-(${val}))`;
                    case UN_LN: return `((n)=>n<=0?0:Math.log(n))(${val})`;
                    case UN_LOG: return `((n)=>n<=0?0:Math.log10(n))(${val})`;
                    case UN_FRAC: return `((n)=>n-Math.floor(n))(${val})`;
                    case UN_ATAN: return `(Math.atan(${val})*57.29577951308232)`;
                    case UN_SIN: usesTrig = true; return `_fsin(${val})`;
                    case UN_COS: usesTrig = true; return `_fcos(${val})`;
                    case UN_TAN:
                        return `v._nativeUnary(${val},${operation})`;
                    default: return `v._nativeUnary(${expression(p[1])},${operation})`;
                }
            }
            case 'quotient_and_mod': {
                usesModQuot = true;
                const left = expression(p[1]), right = expression(p[3]);
                const fixed = environment.constantQuotients === false ? null
                    : p[3]?.type === 'get_func_variable' && localNumericConstants.has(String(p[3].params?.[0]))
                        ? String(localNumericConstants.get(String(p[3].params[0]))) : numericLiteral(p[3]);
                // Literal divisors need no per-sample string parsing. Only
                // arithmetic reporters prove numeric output: inferred locals
                // can still hold raw text. Keep floor and remainder semantics.
                if (fixed !== null && Number(fixed) !== 0 && Number.isFinite(Number(fixed))) {
                    const typed = isBlock(p[1])
                        && ['calc_basic','calc_plus','calc_minus','calc_times','calc_divide','calc_operation','quotient_and_mod'].includes(p[1].type)
                        && isNumericExpression(p[1]);
                    if (typed) return String(p[5]).toUpperCase() === 'MOD'
                        ? `((n)=>n-(${fixed})*Math.floor(n/(${fixed})))(${left})`
                        : `Math.floor((${left})/(${fixed}))`;
                    if(environment.typedNumericHelpers===true) { typedQuotientNodes.add(node); return `${String(p[5]).toUpperCase()==='MOD'?'_tm':'_tq'}${actualNumber(p[1])?3:2}(${left},${fixed})`; }
                    return String(p[5]).toUpperCase() === 'MOD'
                        ? `_fmod(${left},${fixed})` : `_fquot(${left},${fixed})`;
                }
                if(environment.typedNumericHelpers===true) {
                    const kind=(actualNumber(p[1])?1:0)|(actualNumber(p[3])?2:0);
                    if(kind) { typedQuotientNodes.add(node); return `${String(p[5]).toUpperCase()==='MOD'?'_tm':'_tq'}${kind}(${left},${right})`; }
                }
                return String(p[5]).toUpperCase() === 'MOD'
                    ? `_fmod(${left},${right})` : `_fquot(${left},${right})`;
            }
            case 'boolean_basic_operator': {
                if (isDutBlackHexProbe(node)) return p[1] === 'EQUAL'
                    ? '(v.dutCompatibility?0:1)' : '(v.dutCompatibility?1:0)';
                if (environment.constantComparisons !== false && ['EQUAL','NOT_EQUAL'].includes(String(p[1]))
                    && (constantComparison(p[0]) !== null || constantComparison(p[2]) !== null)) {
                    return `((${comparisonOperand(p[0])})${p[1]==='EQUAL'?'===':'!='}(${comparisonOperand(p[2])})?1:0)`;
                }
                if (['EQUAL', 'NOT_EQUAL'].includes(String(p[1]))
                    && (comparisonGlobalSlot(p[0]) !== null || comparisonGlobalSlot(p[2]) !== null)) {
                    const left = comparisonOperand(p[0]), right = comparisonOperand(p[2]);
                    return `((${left})${p[1] === 'EQUAL' ? '===' : '!='}(${right})?1:0)`;
                }
                const left = expression(p[0]), right = expression(p[2]);
                switch (String(p[1])) {
                    case 'EQUAL': return `(v._nativeEqual(${left},${right})?1:0)`;
                    case 'NOT_EQUAL': return `(v._nativeNotEqual(${left},${right})?1:0)`;
                    case 'GREATER': return `((${numeric(p[0])})>(${numeric(p[2])})?1:0)`;
                    case 'LESS': return `((${numeric(p[0])})<(${numeric(p[2])})?1:0)`;
                    case 'GREATER_OR_EQUAL': return `((${numeric(p[0])})>=(${numeric(p[2])})?1:0)`;
                    case 'LESS_OR_EQUAL': return `((${numeric(p[0])})<=(${numeric(p[2])})?1:0)`;
                    default: throw new Error('comparison');
                }
            }
            case 'boolean_and_or': {
                const isOr = String(p[1]).toUpperCase() === 'OR';
                const leftTest = `(${numeric(p[0])}!==0)`;
                const rightTest = `(${numeric(p[2])}!==0)`;
                return isOr ? `(${leftTest}||${rightTest}?1:0)` : `(${leftTest}&&${rightTest}?1:0)`;
            }
            case 'boolean_not': {
                const operand = p[1] !== undefined && p[1] !== null ? p[1] : p[0];
                return `(${numeric(operand)}===0?1:0)`;
            }
            case 'coordinate_mouse': {
                extended = true;
                const isY = String(p[1]).toLowerCase() === 'y';
                return `v._nativeMouseCoord(${isY ? 1 : 0})`;
            }
            case 'is_clicked': {
                extended = true;
                return 'v._nativeIsMouseDown()';
            }
            case 'is_press_some_key': {
                extended = true;
                return `v._nativeIsKeyDown(${Number(p[0]) || 0})`;
            }
            case 'get_project_timer_value': {
                extended = true;
                return 'v._nativeTimer()';
            }
            case 'get_date': {
                extended = true;
                const fieldName = String(p[1] ?? 'second').toLowerCase();
                const fieldMap = {
                    year: 0, month: 1, day: 2, hour: 3, minute: 4, second: 5, day_of_week: 6,
                };
                const field = fieldMap[fieldName] ?? 5;
                return `v._nativeDate(${field})`;
            }
            case 'length_of_list': {
                const slot = resolveList(p[1]);
                return `_l${slot}.length`;
            }
            case 'value_of_index_from_list': {
                const slot = resolveList(p[1]);
                return `_flg(_l${slot},${expression(p[3])})`;
            }
            case 'length_of_string': return `String(${expression(p[1])}??'').length`;
            case 'index_of_string': extended = true; return `(v._nativeIndexOf(${expression(p[1])},${expression(p[3])}))`;
            case 'substring': return `v._nativeSubstring(${expression(p[1])},${expression(p[3])},${expression(p[5])})`;
            case 'replace_string': return `v._nativeReplace(${expression(p[1])},${expression(p[3])},${expression(p[5])})`;
            case 'combine_something': return `v._nativeConcat(${expression(p[1])},${expression(p[3])})`;
            case 'char_at': extended = true; return `v._nativeCharAt(${expression(p[1])},${expression(p[3])})`;
            case 'count_match_string': extended = true; return `v._nativeStringCount(${expression(p[0])},${expression(p[2])})`;
            case 'change_string_case': {
                extended = true;
                const compact = p.length < 4;
                const mode = String(compact ? p[1] : p[3]).toLowerCase();
                const upper = mode.includes('upper') ? 1 : 0;
                return `v._nativeChangeCase(${expression(compact ? p[0] : p[1])},${upper})`;
            }
            case 'coordinate_object': {
                extended = true;
                const property = entityProperties.get(String(p[3] ?? 'x'));
                if (property === undefined) throw new Error('entity property');
                const target = String(p[1] ?? 'self');
                const objectIndex = target === 'self' ? -1 : environment.object(target);
                if (target !== 'self' && objectIndex < 0) throw new Error('entity target');
                return `v._nativeEntityValue(${property},${objectIndex},e)`;
            }
            default:
                if (node.type.startsWith('func_')) return functionCall(node, false);
                throw new Error(`unsupported expression ${node.type}`);
        }
    };

    const renderStatement = (block, loopDepth, isTailStmt) => {
        if (!isBlock(block)) return '';
        const p = block.params || [], body = block.statements || [];
        switch (block.type) {
            case 'set_func_variable': {
                if (localNumericConstants.has(String(p[0]))) return '';
                if (canTco && tailAssignments.has(block)) return `${functionCall(p[1], true)};`;
                const name = localName.get(String(p[0]));
                if (!name) throw new Error('unknown local store');
                return `${name}=${expression(p[1] ?? 0)};`;
            }
            case 'set_variable': {
                const slot = environment.variable(p[0]);
                if (slot === null) throw new Error('host variable store');
                if (environment.globalVariable?.(p[0]) === true) {
                    readsDirectGlobals = true;

                    if (isNumericExpression(p[1])) {
                        return `_vn[${slot}]=(${numeric(p[1])});_vt[${slot}]=0;`;
                    }
                    // An unknown expression can be text (including numeric prefixes or
                    // newlines). Use the same tagged-value store as the interpreter.
                    return environment.sharedNumericHelpers === true
                        ? `v._nativeGlobalTaggedSet(${slot},${expression(p[1])},e);`
                        : `_setG(${slot},${expression(p[1])});`;
                }
                return `v._nativeSetVar(${slot},${expression(p[1])},e);`;
            }
            case 'change_variable': {
                const slot = environment.variable(p[0]);
                if (slot === null) throw new Error('host variable add');
                if (environment.globalVariable?.(p[0]) === true) {
                    readsDirectGlobals = true;

                    if (isNumericExpression(p[1])) {
                        return `if(_vt[${slot}]===0){_vn[${slot}]+=(${numeric(p[1])});}else{v._nativeAddVar(${slot},${expression(p[1])},e);}`;
                    }
                }
                return `v._nativeAddVar(${slot},${expression(p[1])},e);`;
            }
            case 'insert_value_to_list': {
                const slot = resolveList(p[1]);
                writtenLists.add(slot);
                return `v._nativeListInsert(${slot},${expression(p[2])},${expression(p[0])});`;
            }
            case 'change_value_list_index': {
                extended = true;
                const slot = resolveList(p[0]);
                writtenLists.add(slot);
                const idxExpr = numeric(p[1]);
                const valExpr = isNumericExpression(p[2]) ? `(${numeric(p[2])})` : expression(p[2]);
                return environment.sharedNumericHelpers === true
                    ? `v._nativeListWrite(_l${slot},${slot},${idxExpr},${valExpr});`
                    : `_fls(_l${slot},${slot},${idxExpr},${valExpr});`;
            }
            case 'add_value_to_list': {
                extended = true;
                const slot = resolveList(p[1]);
                writtenLists.add(slot);
                const valExpr = isNumericExpression(p[0]) ? `(${numeric(p[0])})` : expression(p[0]);
                return environment.sharedNumericHelpers === true
                    ? `v._nativeListAppend(_l${slot},${slot},${valExpr});`
                    : `_flp(_l${slot},${slot},${valExpr});`;
            }
            case 'remove_value_from_list': {
                extended = true;
                const slot = resolveList(p[1]);
                writtenLists.add(slot);
                return `v._nativeListDelete(${slot},${expression(p[0])});`;
            }
            case 'locate_xy': return `v._nativeLocate(${expression(p[0])},${expression(p[1])});`;
            case 'locate_x': extended = true; return `v._moveTo(${expression(p[0])},v.pen.y);`;
            case 'locate_y': extended = true; return `v._moveTo(v.pen.x,${expression(p[0])});`;
            case 'move_x': extended = true; return `v._nativeMoveToRel(${expression(p[0])},0);`;
            case 'move_y': extended = true; return `v._nativeMoveToRel(0,${expression(p[0])});`;
            case 'start_drawing': extended = true; return 'v._nativePenDown();';
            case 'stop_drawing': extended = true; return 'v._nativePenUp();';
            case 'start_fill':
            case 'TNS_START_FILL':
                extended = true;
                return 'v._nativeFillBegin();';
            case 'stop_fill':
            case 'TNS_STOP_FILL':
                extended = true;
                return 'v._nativeFillEnd();';
            case 'set_color': extended = true; return `v._nativeSetPenColor(${expression(p[0])});`;
            case 'set_fill_color': extended = true; return `v._nativeSetFillColor(${expression(p[0])});`;
            case 'set_thickness': extended = true; return `v._nativeSetPenThickness(${expression(p[0])});`;
            case 'set_brush_tranparency': extended = true; return `v._nativeSetPenOpacity(${expression(p[0])});`;
            case 'brush_erase_all': extended = true; return 'v._nativeEraseAll();';
            case 'stop_object': {
                const mode = String(p[0] ?? 'all');
                if (mode === 'thisThread') {
                    if (isValueFunction) {
                        const headParams = head.params || [];
                        const returnExpr = headParams.length ? headParams[headParams.length - 1] : null;
                        if (returnExpr !== null && returnExpr !== undefined) {
                            return `return ${expression(returnExpr)};`;
                        }
                    }
                    return 'return;';
                }
                throw new Error(`unsupported stop_object mode ${mode}`);
            }
            case '_if':
                if (sampleInit && block.id === sampleQuota.guardId) {
                    return `if(${numeric(p[0])}!==0&&v._nativeSampleQuotaReached(1,_sampleDeadline===null?(_sampleDeadline=${sampleCapture}):_sampleDeadline,${numeric(p[0].params[2])})){${statements(body[0], loopDepth, isTailStmt)}}`;
                }
                return `if(${numeric(p[0])}!==0){${statements(body[0], loopDepth, isTailStmt)}}`;
            case 'if_else': return `if(${numeric(p[0])}!==0){${statements(body[0], loopDepth, isTailStmt)}}else{${statements(body[1], loopDepth, isTailStmt)}}`;
            case 'repeat_while_true': {
                const loopBody = body[0] || [];
                if (!isFastLoopTail(loopBody.at(-1))) throw new Error('yielding while loop');
                nativeLoop = true;
                extended = true;
                const until = String(p[1] ?? 'until') !== 'while';
                const test = until
                    ? `${numeric(p[0])}===0`
                    : `${numeric(p[0])}!==0`;
                return `while(${test}){${SAFEPOINT}${statements(loopBody.slice(0, -1), loopDepth + 1, false)}}`;
            }
            case 'repeat_basic': {
                const loopBody = body[0] || [];
                if (!isFastLoopTail(loopBody.at(-1))) throw new Error('yielding counted loop');
                nativeLoop = true;
                extended = true;
                const counter = `q${loopSerial++}`;
                return `for(let ${counter}=${numeric(p[0])};${counter}>0;${counter}-=1){${SAFEPOINT}${statements(loopBody.slice(0, -1), loopDepth + 1, false)}}`;
            }
            case 'wait_until_true':
                    if (isFastLoopTail(block) || isImmediateWait(block)) return '';
                throw new Error('yielding wait');
            case 'stop_repeat':
                if (loopDepth <= 0) throw new Error('break outside loop');
                return 'break;';
            default:
                if (block.type.startsWith('func_')) return `${functionCall(block, isTailStmt && loopDepth === 0)};`;
                throw new Error(`unsupported statement ${block.type}`);
        }
    };

    // Exact local value numbering for a short straight-line numeric region.
    // Inputs written anywhere in the region are excluded; helper write effects
    // include transitive calls. There is no yield/input/RNG boundary inside it.
    const optimizeRegion = (blocks, loopDepth, tail) => {
        const render = () => blocks.map((block, i) => renderStatement(block, loopDepth, tail && i === blocks.length - 1)).join('');
        const split = () => blocks.length > 1
            ? renderStatement(blocks[0], loopDepth, false) + optimizeRegion(blocks.slice(1), loopDepth, tail) : render();
        if (environment.commonSubexpressions === false) return render();
        const primitiveGuards = new Set(), mirrorGuards = new Set();
        const changedGlobals = new Set(), changedLocals = new Set();
        const roots = [];
        for (const block of blocks) {
            const p = block.params || [];
            if (block.type === 'set_func_variable') changedLocals.add(String(p[0]));
            else if (block.type === 'set_variable' || block.type === 'change_variable') changedGlobals.add(p[0]);
            if (block.type.startsWith('func_')) {
                const target = environment.function(block.type.slice(5));
                if (!target?.numericHelper) return split();
                for (const variable of target.writes || []) changedGlobals.add(variable);
                roots.push(...p.filter(value => value != null));
            } else roots.push(p[1]);
        }
        const pure = node => {
            if (node == null || typeof node === 'number' || typeof node === 'string' || typeof node === 'boolean') return true;
            if (!isBlock(node) || (node.statements || []).some(body => body?.length)) return false;
            const args = node.params || [], local = directLocalName(node);
            if (node.type === 'get_func_variable' && localNumericConstants.has(String(args[0]))) return true;
            if (local) {
                if (!numericParamNames.has(local) && !numericLocalNames.has(local)) primitiveGuards.add(local);
                return true;
            }
            if (['number','positive_number','text'].includes(node.type)) return pure(args[0]);
            if (['True','False','true','false'].includes(node.type)) return true;
            if (node.type === 'get_variable') return environment.variable(args[0]) != null;
            if (node.type === 'calc_basic') return ['PLUS','MINUS','MULTI','DIVIDE'].includes(args[1]) && pure(args[0]) && pure(args[2]);
            if (node.type === 'calc_operation') return ['square','root','sqrt','abs','negative','round','floor','ceil','sin','cos','tan','asin','acos','atan','ln','log'].includes(String(args[3]).toLowerCase()) && pure(args[1]);
            if (node.type === 'value_of_index_from_list') {
                if (!numericMirrorGeneration && !resumableGeneration) return false;
                const slot = resolveList(args[1]);
                if (writtenLists.has(slot) || !numericKernelLists.includes(slot)) return false;
                mirrorGuards.add(slot);
                return pure(args[3]);
            }
            if (node.type.startsWith('func_')) {
                const target = environment.function(node.type.slice(5));
                if (!target?.numericHelper) return false;
                for (const variable of target.writes || []) changedGlobals.add(variable);
                return args.every(pure);
            }
            return false;
        };
        if (!roots.every(pure)) return split();
        const stable = node => {
            if (!isBlock(node)) return true;
            if (node.type.startsWith('func_')) return false;
            if (node.type === 'get_variable' && changedGlobals.has(node.params?.[0])) return false;
            if (node.type === 'get_func_variable' && changedLocals.has(String(node.params?.[0]))) return false;
            return (node.params || []).every(stable);
        };
        const patterns = new Map();
        const key = node => {
            if (!isBlock(node)) return typeof node === 'string' ? JSON.stringify(node) : String(node);
            const p = node.params;
            if (!p || !p.length) return node.type;
            return `${node.type}(${p.map(key).join(',')})`;
        };
        const collect = node => {
            if (!isBlock(node)) return 0;
            let weight = (node.params || []).reduce((sum, child) => sum + collect(child), 0);
            if (node.type === 'value_of_index_from_list') weight += 3;
            else if (node.type === 'calc_basic') weight += node.params?.[1] === 'DIVIDE' ? 4 : 1;
            else if (node.type === 'calc_operation') weight += ['root','sqrt','sin','cos','tan','ln','log'].includes(String(node.params?.[3])) ? 8 : 1;
            if ((node.type === 'calc_basic' || node.type === 'calc_operation') && isNumericExpression(node) && weight >= 5 && stable(node)) {
                const id = key(node), pattern = patterns.get(id);
                if (pattern) pattern.nodes.push(node); else patterns.set(id,{id,weight,nodes:[node]});
            }
            return weight;
        };
        roots.forEach(collect);
        const candidates = [...patterns.values()].filter(value => value.nodes.length > 1)
            .sort((a,b) => (b.nodes.length-1)*b.weight-(a.nodes.length-1)*a.weight).slice(0,12).sort((a,b) => a.weight-b.weight);
        if (!candidates.length) return split();
        const guard = [...primitiveGuards].map(name => `(${name}===null||typeof ${name}==='number'||typeof ${name}==='string'||typeof ${name}==='boolean'||typeof ${name}==='undefined')`)
            .concat([...mirrorGuards].map(slot => `_n${slot}!==null`)).join('&&');
        const original = guard ? render() : '';
        if (original.length > 8192) return split();
        for (const slot of mirrorGuards) { referencedLists.add(slot); numericReadLists.add(slot); }
        const previous = commonAliases;
        commonAliases = new WeakMap();
        try {
            let prefix = '';
            for (const candidate of candidates) {
                const name = `_cse${commonSerial++}`;
                prefix += `const ${name}=${expression(candidate.nodes[0])};`;
                for (const node of candidate.nodes) commonAliases.set(node,name);
                sharedPatterns.add(candidate.id);
            }
            const optimized = prefix + render();
            return guard ? `if(${guard}){${optimized}}else{${original}}` : optimized;
        } finally { commonAliases = previous; }
    };
    const statements = (list, loopDepth = 0, isTail = true) => {
        const blocks = list || [], output = [];
        const eligible = block => isBlock(block) && (['set_variable','change_variable','set_func_variable'].includes(block.type) || block.type.startsWith('func_'));
        for (let i = 0; i < blocks.length;) {
            if (!eligible(blocks[i])) { output.push(renderStatement(blocks[i],loopDepth,isTail && i === blocks.length-1)); i++; continue; }
            let end = i+1;
            while (end < blocks.length && end-i < 3 && eligible(blocks[end])) end++;
            output.push(optimizeRegion(blocks.slice(i,end),loopDepth,isTail && end === blocks.length));
            i = end;
        }
        return output.join('');
    };

    try {
        const body = (head.statements || []).map((list, index, all) => statements(list, 0, index === all.length - 1)).join('');
        let returnStatement = 'return undefined;';
        if (isValueFunction) {
            const headParams = head.params || [];
            const returnExpr = headParams.length ? headParams[headParams.length - 1] : null;
            if (returnExpr !== null && returnExpr !== undefined) {
                returnStatement = `return ${expression(returnExpr)};`;
            }
        }
        const callArgs = params.length ? `,${params.join(',')}` : '';
        const globalInit = readsDirectGlobals
            ? 'const _vn=v.varNum,_vt=v.varTag,_vs=v.varStr'
                + (environment.globalCoercionCache !== false ? ',_gns=v.globalNumberSources,_gnv=v.globalNumberValues,_gcs=v.globalComparisonSources,_gcv=v.globalComparisonValues' : '')
                + (environment.sharedNumericHelpers === true ? ';' : ',_setG=(s,val)=>{if(typeof val==="string"&&val.length<=1024){_vs[s]=val;_vt[s]=1;}else if(typeof val==="number"){_vn[s]=val;_vt[s]=0;}else{v._nativeSetVar(s,val,e);}};')

            : '';
        const invariantInit = [...invariantGlobalSlots].map(s => `const _igv${s}=(_vt[${s}]===1?_vs[${s}]:_vn[${s}]),_ign${s}=typeof _igv${s}==='number'?_igv${s}:(Number.parseFloat(_igv${s})||0);`).join('');
        const listInit = referencedLists.size > 0
            ? `${[...referencedLists].map((s) => `const _l${s}=v._listAt(${s});`).join('')}`
                + (environment.sharedNumericHelpers === true ? 'const _flng=v._nativeListNumericRead,_flg=v._nativeListTaggedRead;'
                : 'const _flng=(l,i)=>{const a=(i|0)===i?i-1:Math.round(+i||0)-1;if(a<0||a>=l.length)return 0;const v=l[a];return typeof v==="number"?v:(Number.parseFloat(v)||0);};'
                + 'const _flg=(l,i)=>{const a=(i|0)===i?i-1:Math.round(+i||0)-1;if(a<0||a>=l.length)return 0;const v=l[a];if(typeof v==="number")return v;return (typeof v==="string"&&/^-?\\d+\\.?\\d*(?:[eE][+-]?\\d+)?$/.test(v))?+v:(v??"");};')
                + (environment.sharedNumericHelpers === true ? '' : 'const _fls=(l,idx,i,val)=>{const a=(i|0)===i?i-1:Math.round(+i||0)-1;if(a>=0&&a<l.length){l[a]=val;v.listVersions[idx]++;}};'
                + 'const _flp=(l,idx,val)=>{l.push(val);v.listVersions[idx]++;if(v.listGrowthThisTick)v.listGrowthThisTick[idx]=(v.listGrowthThisTick[idx]||0)+1;};')
            : '';
        const trigInit = usesTrig
            ? 'const _st=v._nativeSinTable,_ct=v._nativeCosTable,'
                + '_fsin=(d)=>{const a=d%360;const e=Number.isInteger(a)?_st[a]:undefined;return e!==undefined?e:Math.sin(a*0.017453292519943295);},'
                + '_fcos=(d)=>{const a=d%360;const e=Number.isInteger(a)?_ct[a]:undefined;return e!==undefined?e:Math.cos(a*0.017453292519943295);};'
            : '';
        const modQuotInit = usesModQuot
            ? (environment.typedNumericHelpers===true?'const _tq1=v._nativeQuotNumLeft,_tq2=v._nativeQuotNumRight,_tq3=v._nativeQuotNumbers,_tm1=v._nativeModNumLeft,_tm2=v._nativeModNumRight,_tm3=v._nativeModNumbers;':'') + (environment.sharedNumericHelpers === true ? 'const _fmod=v._nativeFloorMod,_fquot=v._nativeFloorQuotient;' : 'const _fmod=(n,d)=>{const b=typeof d==="number"?d:(Number.parseFloat(d)||0);if(b===0)return 0;const a=typeof n==="number"?n:(Number.parseFloat(n)||0);return a-b*Math.floor(a/b);},'
                + '_fquot=(n,d)=>{const b=typeof d==="number"?d:(Number.parseFloat(d)||0);if(b===0)return 0;const a=typeof n==="number"?n:(Number.parseFloat(n)||0);return Math.floor(a/b);};')
            : '';
        const wrappedBody = recursive
            ? (canTco
                ? `__tco:for(;;){${numericParamInit()}${locals()}${body}${returnStatement}}`
                : `function self(v,e,d,${params.join(',')}){if(d>=v.maxCallDepth){v.stats.overruns+=1;return 0;}${numericParamInit()}${locals()}${body}${returnStatement}}return self(v,e,0${callArgs});`)
            : `${numericParamInit()}${locals()}${body}${returnStatement}`;
        const markedSource = `function(v,e,${params.join(',')}){"use strict";${sampleInit}${globalInit}${invariantInit}${listInit}${trigInit}${modQuotInit}${wrappedBody}}`;
        let source = markedSource.replaceAll(SAFEPOINT, '');
        numericKernelLists = [];
        if ((nativeLoop && dependencies.size === 0)
            || (environment.listsReadOnly && (recursive || meta.nativeBoundedWork))) {
            numericKernelLists = [...numericReadLists].filter(slot => !writtenLists.has(slot));
            if (numericKernelLists.length) {
                numericMirrorGeneration = true;
                loopSerial = 0;
                const fastBody = (head.statements || []).map((list, index, all) => statements(list, 0, index === all.length - 1)).join('');
                const fastReturn = isValueFunction ? `return ${expression(topReturn)};` : 'return undefined;';
                numericMirrorGeneration = false;
                const fastWrapped = canTco && recursive
                    ? `__tco:for(;;){${numericParamInit()}${locals()}${fastBody}${fastReturn}}`
                    : (recursive
                        ? `function self(v,e,d,${params.join(',')}){if(d>=v.maxCallDepth){v.stats.overruns+=1;return 0;}${numericParamInit()}${locals()}${fastBody}${fastReturn}}return self(v,e,0${callArgs});`
                        : `${numericParamInit()}${locals()}${fastBody}${fastReturn}`);
                const mirrors = numericKernelLists.map(slot => {
                    const aliasGuard = [...writtenLists].map(w => `_l${slot}!==_l${w}`).join('&&') || 'true';
                    return `const _n${slot}=(${aliasGuard})?v._nativeNumericList(_l${slot},${slot}):null;`;
                }).join('');
                const guard = numericKernelLists.map(slot => `_n${slot}!==null`).join('&&');
                source = `function(v,e,${params.join(',')}){"use strict";${sampleInit}${globalInit}${invariantInit}${listInit}${trigInit}${modQuotInit}${mirrors}if(${guard}){${fastWrapped}}else{${wrappedBody}}}`.replaceAll(SAFEPOINT, '');
            }
        }
        // Non-recursive parents as well as recursive/TCO functions become
        // generators so long loops and recursive steps can yield through the
        // complete native call chain instead of being hidden behind synchronous calls.
        const resumable = Boolean(nativeLoop || dependencies.size > 0 || recursive);
        let resumableSource = null;
        if (resumable) {
            try {
                resumableGeneration = true;
                numericMirrorGeneration = numericKernelLists.length > 0;
                loopSerial = 0;
                const resumableBody = (head.statements || [])
                    .map((list, index, all) => statements(list, 0, index === all.length - 1)).join('');
                let rReturnStatement = 'return undefined;';
                if (isValueFunction) {
                    const headParams = head.params || [];
                    const returnExpr = headParams.length ? headParams[headParams.length - 1] : null;
                    if (returnExpr !== null && returnExpr !== undefined) {
                        rReturnStatement = `return ${expression(returnExpr)};`;
                    }
                }
                const rWrapped = canTco && recursive
                    ? `__tco:for(;;){${SAFEPOINT}${numericParamInit()}${locals()}${resumableBody}${rReturnStatement}}`
                    : (recursive
                        ? `function* self(v,e,d,${params.join(',')}){if(d>=v.maxCallDepth){v.stats.overruns+=1;return 0;}${SAFEPOINT}${numericParamInit()}${locals()}${resumableBody}${rReturnStatement}}return yield* self(v,e,0${callArgs});`
                        : `${numericParamInit()}${locals()}${resumableBody}${rReturnStatement}`);
                const mirrorInit = numericKernelLists.map(slot => `let _n${slot}=null;`).join('');
                const refreshMirrors = numericKernelLists.map(slot => {
                    const aliasGuard = [...writtenLists].map(w => `_l${slot}!==_l${w}`).join('&&') || 'true';
                    return `_n${slot}=(${aliasGuard})?v._nativeNumericList(_l${slot},${slot}):null;`;
                }).join('');
                const liveInvariants = invariantInit.replaceAll('const _igv', 'let _igv');
            const refreshInvariants = [...invariantGlobalSlots].map(slot => `_igv${slot}=(_vt[${slot}]===1?_vs[${slot}]:_vn[${slot}]);_ign${slot}=typeof _igv${slot}==='number'?_igv${slot}:(Number.parseFloat(_igv${slot})||0);`).join('');
            const resultsInit = resumptionResults.size ? `let ${[...resumptionResults].join(',')};` : '';
            resumableSource = `function*(v,e,${params.join(',')}){"use strict";let fl=0;${sampleInit}${globalInit}${liveInvariants}${resultsInit}${listInit}${trigInit}${modQuotInit}${mirrorInit}${refreshMirrors}${rWrapped.replaceAll(
                    SAFEPOINT,
                    `if(v._nativeBudgetCheckpoint()){yield 0;v.nativeResumeEpoch=(v.nativeResumeEpoch||0)+1;${refreshMirrors}${refreshInvariants}}`,
                )}}`;

            } catch {
                // Synchronous native lowering remains valid even when the
                // optional continuation variant cannot be generated.
                resumableSource = null;
            } finally {
                resumableGeneration = false;
                numericMirrorGeneration = false;
            }
        }
        return {
            source,
            resumableSource,
            dependencies: [...dependencies],
            readLists: [...referencedLists],
            recursive,
            extended,
            nativeLoop,
            numericKernelLists,
            inlinedNumericFunctions: [...inlinedNumericFunctions],
            commonSubexpressions: sharedPatterns.size,
            localNumericConstants: localNumericConstants.size,
            typedQuotients: typedQuotientNodes.size,
            taggedOperations, constantComparisons,
            tailLoop: Boolean(canTco && recursive),
            valueTailLoop: Boolean(isValueFunction && canTco && recursive),
        };
    } catch (error) {
        environment?.onFailure?.(error?.message || String(error));
        return null;
    }
}
