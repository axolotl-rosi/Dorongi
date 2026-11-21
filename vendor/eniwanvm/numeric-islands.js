/* 이 파일은 public/eniwanvm/numeric-islands.js의 사본입니다.
 * 직접 고치지 마세요 — 원본을 고치고 `node tools/build-extension.mjs`를 다시 돌리세요.
 * 두 벌이 갈라지면 대시보드와 확장이 서로 다른 VM으로 돌게 됩니다. */
/** Conservative work contracts for input-free, structurally bounded numeric calls.
 * Contracts change execution granularity only; all arithmetic stays in the
 * existing native function. No project IDs, formulas or scene names are used.
 */
const EXPR = new Set(['number', 'positive_number', 'text', 'True', 'False', 'true', 'false', 'calc_basic', 'calc_operation', 'calc_rand', 'boolean_basic_operator', 'boolean_and_or', 'boolean_not', 'get_variable', 'get_func_variable', 'length_of_list', 'value_of_index_from_list', 'coordinate_object', 'quotient_and_mod']);
const STMT = new Set(['set_variable', 'change_variable', 'set_func_variable', '_if', 'if_else', 'stop_object']);
const node = x => x && typeof x === 'object' && typeof x.type === 'string';

// A source quota is a cooperative work boundary, not a clock. Certify only
// an increasing, bounded cursor with an input-free, numeric buffer callee.
// Keep the certificate deliberately narrower than general native lowering.
export function samplingQuotaContract(fn, meta, functions, effects) {
    const ownEffect = effects.get(String(fn.id));
    if (!ownEffect || ownEffect.unknownCalls || ownEffect.readsHostOrInput || ownEffect.usesRandom) return null;
    const head = (fn.content || []).flat().find(x => x?.type === 'function_create');
    const body = head?.statements?.[0];
    if (meta.arity !== 1 || !body || body.length !== 2 || head.statements.length !== 1) return null;
    const [save, loop] = body;
    if (!node(save) || !node(loop)) return null;
    const get = (x, type) => x?.type === type ? x.params?.[0] : undefined;
    const sample = get(save.params?.[1], 'get_variable');
    const start = save.params?.[0];
    if (save.type !== 'set_func_variable' || sample === undefined || !meta.localSlots.has(start)
        || loop.type !== 'repeat_while_true' || loop.params?.[1] !== 'while') return null;
    const test = loop.params[0], cursor = get(test?.params?.[0], 'get_variable');
    const limit = get(test?.params?.[2], 'get_variable');
    if (test?.type !== 'boolean_basic_operator' || test.params[1] !== 'LESS_OR_EQUAL'
        || cursor === undefined || limit === undefined || new Set([cursor, limit, sample]).size !== 3) return null;
    const steps = loop.statements?.[0];
    if (steps?.length !== 4 || loop.statements.length !== 1 || !steps.every(node)) return null;
    const [guard, call, advance, tail] = steps;
    const cond = guard.params?.[0], difference = cond?.params?.[0];
    if (!guard.id || !loop.id || guard.type !== '_if' || cond?.type !== 'boolean_basic_operator'
        || cond.params[1] !== 'GREATER_OR_EQUAL' || cond.params[2]?.type !== meta.params[0]
        || difference?.type !== 'calc_basic' || difference.params[1] !== 'MINUS'
        || get(difference.params[0], 'get_variable') !== sample
        || get(difference.params[2], 'get_func_variable') !== start
        || guard.statements?.length !== 1 || guard.statements[0]?.length !== 1
        || guard.statements[0][0].type !== 'stop_repeat' || !call.type?.startsWith('func_')) return null;
    const inc = advance.params?.[1];
    const step = inc?.type === 'calc_basic' ? literal(inc.params[2]) : null;
    if (advance.type !== 'set_variable' || advance.params[0] !== cursor
        || get(inc?.params?.[0], 'get_variable') !== cursor
        || !(inc.params[1] === 'PLUS' && step === 1 || inc.params[1] === 'MINUS' && step === -1)) return null;
    const fastTail = x => x?.type === 'wait_until_true'
        && x.params?.[0]?.type === 'boolean_not'
        && x.params[0].params?.[1]?.type === 'continue_repeat'
        && x.params.slice(1).every(v => v == null)
        && x.params[0].params.every((v, i) => i === 1 || v == null)
        && (x.params[0].params[1].params || []).every(v => v == null)
        && [x, x.params[0], x.params[0].params[1]].every(v => !(v.statements || []).some(s => s?.length));
    if (!fastTail(tail)) return null;
    const calleeId = call.type.slice(5), effect = effects.get(calleeId);
    if (!effect || effect.unknownCalls || effect.readsHostOrInput || effect.usesRandom
        || !effect.listAccess || !effect.variableWrites.has(sample)
        || effect.variableWrites.has(cursor) || effect.variableWrites.has(limit)) return null;
    const allowed = new Set(['function_create', 'function_create_value', 'function_field_label',
        'function_field_string', 'number', 'positive_number', 'text', 'True', 'False',
        'calc_basic', 'calc_operation', 'quotient_and_mod', 'boolean_basic_operator',
        'boolean_and_or', 'boolean_not', 'get_variable', 'get_func_variable', 'set_variable',
        'change_variable', 'set_func_variable', 'length_of_list', 'value_of_index_from_list',
        'change_value_list_index', 'set_value_list_index', '_if', 'if_else', 'stop_repeat',
        'stop_object', 'repeat_basic', 'repeat_while_true']);
    const visited = new Set(), active = new Set();
    let valid = true;
    const walk = x => {
        if (Array.isArray(x)) { x.forEach(walk); return; }
        if (!node(x) || !valid) return;
        if (fastTail(x)) return;
        if (x.type.startsWith('func_')) visit(x.type.slice(5));
        else if (!allowed.has(x.type) && !/^(string|number)Param_/.test(x.type)) valid = false;
        if (x.type === 'stop_object' && x.params?.[0] !== 'thisThread') valid = false;
        (x.params || []).forEach(walk);
        (x.statements || []).forEach(walk);
    };
    const visit = id => {
        if (active.has(id)) { valid = false; return; }
        if (visited.has(id)) return;
        const target = functions.get(id), e = effects.get(id);
        if (!target || !e || e.unknownCalls || e.readsHostOrInput || e.usesRandom) { valid = false; return; }
        active.add(id); walk(target.content); active.delete(id); visited.add(id);
    };
    visit(calleeId);
    // Call arguments must also be arithmetic, without additional function calls.
    const hasCall = x => Array.isArray(x) ? x.some(hasCall) : node(x)
        && (x.type.startsWith('func_') || (x.params || []).some(hasCall) || (x.statements || []).some(hasCall));
    if (hasCall(call.params || [])) valid = false;
    (call.params || []).forEach(walk);
    const hasLoop = x => Array.isArray(x) ? x.some(hasLoop) : node(x)
        && (x.type === 'repeat_basic' || x.type === 'repeat_while_true'
            || (x.params || []).some(hasLoop) || (x.statements || []).some(hasLoop));
    const loopCallees = [...visited].filter(id => hasLoop(functions.get(id).content));
    return valid ? { guardId: guard.id, loopId: loop.id, cursor, limit, callees: loopCallees } : null;
}
const literal = x => {
  const raw = node(x) && ['number', 'positive_number', 'text'].includes(x.type) ? x.params?.[0] : x;
  if (typeof raw !== 'number' && !(typeof raw === 'string' && /^-?\d+\.?\d*(?:[eE][+-]?\d+)?$/.test(raw))) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
};
export function numericIslandContracts(functions, metadata, effects, env) {
  const ids = new Map(functions.map((f, i) => [String(f.id), i]));
  const contracts = functions.map((fn, index) => {
    const meta = metadata[index],
      effect = effects.get(String(fn.id));
    if (!meta.nativeSource || !effect || effect.unknownCalls || !meta.nativeReadOnlyLists) return null;
    if (meta.fusedKernel) return {
      work: 128,
      calls: [],
      counter: -1,
      bounds: []
    };
    if (meta.locals.some(local => !(typeof local.value === 'number' || typeof local.value === 'string' && local.value.length <= 128 && /^-?\d+\.?\d*(?:[eE][+-]?\d+)?$/.test(local.value) && Number.isFinite(Number(local.value))))) return null;
    const head = (fn.content || []).flat().find(b => node(b) && b.type.startsWith('function_create'));
    if (!head) return null;
    const fanout = x => {
      if (!node(x)) return 0;
      const own = x.type === 'func_' + fn.id ? 1 : 0;
      const p = (x.params || []).reduce((n, x) => n + fanout(x), 0);
      const branches = (x.statements || []).map(b => (b || []).reduce((n, x) => n + fanout(x), 0));
      return own + p + (x.type === 'if_else' ? Math.max(0, ...branches) : branches.reduce((a, b) => a + b, 0));
    };
    const params = new Set(meta.params),
      selfCalls = [],
      calls = [],
      assignedParams = new Set(),
      globals = new Set();
    let work = 0,
      valid = true,
      selfRead = false;
    const limit = x => {
      const n = literal(x);
      if (n !== null) return {
        n
      };
      if (!node(x)) return null;
      const p = x.params || [];
      if (x.type === 'get_variable' && !effect.variableWrites.has(p[0]) && env.globalVariable(p[0])) return {
        v: env.variable(p[0])
      };
      if (x.type === 'length_of_list') return {
        l: env.list(p[1])
      };
      if (x.type === 'calc_basic' && ['PLUS', 'MINUS', 'MULTI', 'DIVIDE'].includes(p[1])) {
        const a = limit(p[0]),
          b = limit(p[2]);
        if (a && b) return {
          op: p[1],
          a,
          b
        };
      }
      return null;
    };
    const bounds = (test, truth, param) => {
      if (!node(test)) return [];
      const p = test.params || [];
      if (test.type === 'boolean_not') return bounds(p[1], !truth, param);
      if (test.type === 'boolean_and_or' && (truth && p[1] === 'AND' || !truth && p[1] === 'OR')) return [...bounds(p[0], truth, param), ...bounds(p[2], truth, param)];
      if (test.type === 'boolean_basic_operator') {
        let a = p[0],
          b = p[2],
          op = p[1];
        if (b?.type === param) {
          [a, b] = [b, a];
          op = {
            LESS: 'GREATER',
            LESS_OR_EQUAL: 'GREATER_OR_EQUAL',
            GREATER: 'LESS',
            GREATER_OR_EQUAL: 'LESS_OR_EQUAL'
          }[op];
        }
        if (a?.type === param && (truth && ['LESS', 'LESS_OR_EQUAL'].includes(op) || !truth && ['GREATER', 'GREATER_OR_EQUAL'].includes(op))) {
          const bound = limit(b);
          if (bound) return [bound];
        }
      }
      return [];
    };
    const walk = (x, path = []) => {
      if (!node(x)) return;
      work += 1;
      const p = x.params || [],
        type = x.type;
      if (type === 'coordinate_object') {
        if (p[1] !== 'self' || !['x', 'y'].includes(p[3])) valid = false;else selfRead = true;
      }
      if (['number', 'positive_number', 'text'].includes(type) && literal(x) === null) valid = false;
      if (['get_variable', 'change_variable', 'set_variable'].includes(type)) {
        if (!env.globalVariable(p[0])) valid = false;else globals.add(env.variable(p[0]));
      }
      if (type.startsWith('func_')) {
        const target = ids.get(type.slice(5));
        if (target === undefined) {
          valid = false;
          return;
        }
        if (target === index) selfCalls.push({
          args: p,
          path
        });else calls.push({
          index: target,
          args: p.map(literal)
        });
      } else if (!params.has(type) && !EXPR.has(type) && !STMT.has(type)) {
        valid = false;
        return;
      }
      if (type === 'calc_operation' && ['factorial'].includes(String(p[3]).toLowerCase())) valid = false;
      if (type === 'stop_object' && p[0] !== 'thisThread') valid = false;
      if (type === 'set_func_variable') assignedParams.add(String(p[0]));
      for (const arg of p) walk(arg, path);
      if (type === '_if' || type === 'if_else') {
        for (let branch = 0; branch < (x.statements || []).length; branch++) for (const child of x.statements[branch] || []) walk(child, [...path, [p[0], branch === 0]]);
      } else for (const branch of x.statements || []) for (const child of branch || []) walk(child, path);
    };
    for (const branch of head.statements || []) for (const child of branch || []) walk(child);
    if (head.type === 'function_create_value') walk(head.params?.at(-1));
    if (!valid) return null;
    if (!selfCalls.length) return {
      work,
      calls,
      counter: -1,
      bounds: [],
      globals: [...globals]
    };
    // Each recursive edge must increase the same numeric parameter and be
    // dominated by an upper-bound condition. No loop or mutual recursion.
    for (let counter = 0; counter < meta.arity; counter++) {
      const name = meta.params[counter],
        all = [];
      let step = Infinity;
      if (assignedParams.has(name)) continue;
      for (const call of selfCalls) {
        const arg = call.args[counter],
          p = arg?.params || [];
        let delta = null;
        if (arg?.type === 'calc_basic' && p[1] === 'PLUS') {
          if (p[0]?.type === name) delta = literal(p[2]);else if (p[2]?.type === name) delta = literal(p[0]);
        }
        const guards = call.path.flatMap(([test, truth]) => bounds(test, truth, name));
        if (!(Number.isSafeInteger(delta) && delta > 0) || !guards.length) {
          all.length = 0;
          break;
        }
        step = Math.min(step, delta);
        all.push(guards);
      }
      if (all.length === selfCalls.length) return {
        work,
        calls,
        counter,
        step,
        bounds: all,
        globals: [...globals],
        selfRead,
        fanout: (head.statements || []).flat().reduce((n, x) => n + fanout(x), 0)
      };
    }
    return null;
  });
  // A contract is only valid if its entire dependency graph is certified.
  const status = new Uint8Array(contracts.length);
  const good = i => {
    if (status[i]) return status[i] === 2;
    if (!contracts[i]) {
      status[i] = 3;
      return false;
    }
    status[i] = 1;
    const ok = contracts[i].calls.every(j => good(j.index));
    status[i] = ok ? 2 : 3;
    return ok;
  };
  return contracts.map((c, i) => {
    if (!good(i)) return null;
    const leaves = new Map(),
      seen = new Set();
    const read = x => {
      if ('v' in x) leaves.set('v' + x.v, x);else if ('l' in x) leaves.set('l' + x.l, x);else if (x.op) {
        read(x.a);
        read(x.b);
      }
    };
    const scan = j => {
      if (seen.has(j)) return;
      seen.add(j);
      for (const guards of contracts[j].bounds) for (const b of guards) read(b);
      for (const call of contracts[j].calls) scan(call.index);
    };
    scan(i);
    const reads = new Set(),
      sets = new Set(),
      adds = new Set(),
      badAdds = new Set();
    const collect = x => {
      if (Array.isArray(x)) {
        for (const b of x) collect(b);
        return;
      }
      if (!node(x)) return;
      const p = x.params || [];
      if (x.type === 'get_variable') reads.add(env.variable(p[0]));
      if (x.type === 'set_variable') sets.add(env.variable(p[0]));
      if (x.type === 'change_variable') {
        const slot = env.variable(p[0]);
        adds.add(slot);
        if (p[1]?.type !== 'get_variable') badAdds.add(slot);
      }
      for (const arg of p) collect(arg);
      for (const branch of x.statements || []) collect(branch);
    };
    for (const j of seen) collect(functions[j].content);
    const accumulators = [...adds].filter(slot => !reads.has(slot) && !sets.has(slot) && !badAdds.has(slot));
    return {
      ...c,
      accumulators,
      workCap: c.selfRead && c.fanout === 1 ? 1048576 : 128000,
      inputs: [...leaves.values()],
      lists: [...new Set([...seen].flatMap(j => metadata[j].nativeReadLists || []))],
      globals: [...new Set([...seen].flatMap(j => contracts[j].globals || []))]
    };
  });
}
function limitValue(x, v) {
  if ('n' in x) return x.n;
  if ('v' in x) {
    const a = v.varTag[x.v] === 1 ? v.varStr[x.v] : v.varNum[x.v];
    return typeof a === 'number' ? a : typeof a === 'string' && /^-?\d+\.?\d*(?:[eE][+-]?\d+)?$/.test(a) ? Number(a) : Infinity;
  }
  if ('l' in x) return v._listAt(x.l).length;
  const a = limitValue(x.a, v),
    b = limitValue(x.b, v);
  switch (x.op) {
    case 'PLUS':
      return a + b;
    case 'MINUS':
      return a - b;
    case 'MULTI':
      return a * b;
    case 'DIVIDE':
      return b === 0 ? 0 : a / b;
    default:
      return Infinity;
  }
}

/** Maximum work in one small synchronous island, or Infinity (use generator). */
export function numericIslandWork(index, args, v, ceiling = 128000) {
  const contracts = v.program.functions;
  const root = contracts[index]?.nativeNumericIsland;
  if (!root || root.schema !== 1) return Infinity;
  const count = root.counter < 0 ? 0 : Number(args?.[root.counter]);
  if (!Number.isSafeInteger(count) || count < 0) return Infinity;
  const cache = v.numericIslandCosts || (v.numericIslandCosts = []);
  let entry = cache[index],
    changed = !entry || entry.ceiling !== ceiling;
  if (!changed) for (let i = 0; i < root.inputs.length; i++) if (entry.values[i] !== limitValue(root.inputs[i], v)) {
    changed = true;
    break;
  }
  if (changed) entry = cache[index] = {
    values: root.inputs.map(x => limitValue(x, v)),
    ceiling,
    costs: new Map()
  };
  if (entry.costs.has(count)) return entry.costs.get(count);
  const visit = (i, argv, path = new Set()) => {
    const c = contracts[i]?.nativeNumericIsland;
    if (!c || path.has(i)) return Infinity;
    let iterations = 1;
    if (c.counter >= 0) {
      const raw = argv?.[c.counter],
        a = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
      // Dependencies are entered with a nonnegative counter in these
      // contracts. Without actual call arguments, do not assume that:
      // caller conservatively uses the worst certified entry, zero.
      if (!Number.isSafeInteger(a) || a < 0) return Infinity;
      const bound = Math.max(...c.bounds.map(guards => Math.min(...guards.map(x => limitValue(x, v)))));
      if (!Number.isFinite(bound)) return Infinity;
      iterations = Math.max(1, Math.floor((bound - a) / c.step) + 2);
      if (iterations > (c.selfRead && c.fanout === 1 ? 128 : 32)) return Infinity;
    }
    const next = new Set(path);
    next.add(i);
    let work = c.work;
    for (const dep of c.calls) {
      // Calls into recursive dependencies must have a nonnegative
      // literal entry counter, recorded by the compiler (see below).
      const target = typeof dep === 'number' ? dep : dep.index;
      const depArgs = typeof dep === 'number' ? null : dep.args;
      work += visit(target, depArgs, next);
      if (work > ceiling) return Infinity;
    }
    const branches = c.fanout || c.bounds.length;
    let total = 0,
      mult = 1;
    for (let n = 0; n < iterations; n++) {
      total += work * mult;
      if (total > ceiling) return Infinity;
      mult *= branches;
    }
    return total;
  };
  const work = visit(index, args);
  if (entry.costs.size >= 64) entry.costs.clear();
  entry.costs.set(count, work);
  return work;
}

/** Closed numeric domains. Start from numeric initial cells and eliminate any
 * variable/local whose project writes can introduce nonnumeric data. Parameters
 * are unknown except in a pure value helper under a numeric-argument contract.
 * No store or arithmetic semantics are changed by this proof.
 */
export function numericGlobalCertificates(project, metadata, env) {
  const numeric = x => typeof x === 'number' || typeof x === 'string' && x.length <= 128 && /^-?\d+\.?\d*(?:[eE][+-]?\d+)?$/.test(x) && Number.isFinite(Number(x));
  const flags = env.variables.map(v => numeric(v.initial) && !(v.ownerObject >= 0) && v.hostSlot === undefined);
  const functions = project.functions || [];
  const ids = new Map(functions.map((f, i) => [String(f.id), i]));
  const heads = functions.map(f => (f.content || []).flat().find(x => node(x) && x.type.startsWith('function_create')));
  const helpers = metadata.map((m, i) => !!m.nativePure && heads[i]?.type === 'function_create_value');
  let visits=env.maxVisits??250000,exhausted=false;
  const walk = (x, visit) => {
    if(exhausted)return;
    if(--visits<0){exhausted=true;return;}
    if (Array.isArray(x)) {
      for (const child of x) walk(child, visit);
      return;
    }
    if (!node(x)) return;
    visit(x);
    for (const child of x.params || []) walk(child, visit);
    for (const branch of x.statements || []) walk(branch, visit);
  };
  for (let pass = 0; pass < 64; pass++) {
    let changed = false;
    const expr = (x, locals) => {
      if(exhausted)return false;
      if(--visits<0){exhausted=true;return false;}
      if (!node(x)) return false;
      const p = x.params || [];
      if (locals.has(x.type)) return locals.get(x.type);
      switch (x.type) {
        case 'number':
        case 'positive_number':
        case 'text':
          return numeric(p[0]);
        case 'True':
        case 'False':
        case 'true':
        case 'false':
        case 'length_of_list':
        case 'calc_rand':
        case 'calc_operation':
        case 'quotient_and_mod':
        case 'boolean_basic_operator':
        case 'boolean_and_or':
        case 'boolean_not':
          return true;
        case 'coordinate_object':
          return p[1] === 'self' && ['x', 'y'].includes(p[3]);
        case 'get_variable':
          return flags[env.variable(p[0])] === true;
        case 'get_func_variable':
          return locals.get(String(p[0])) === true;
        case 'calc_basic':
          return ['MINUS', 'MULTI', 'DIVIDE'].includes(p[1]) || p[1] === 'PLUS' && expr(p[0], locals) && expr(p[2], locals);
        default:
          {
            const index = x.type.startsWith('func_') ? ids.get(x.type.slice(5)) : undefined;
            return index !== undefined && helpers[index] && p.slice(0, metadata[index].arity).every(arg => expr(arg, locals)) && p.length >= metadata[index].arity;
          }
      }
    };
    const localState = (i, assumeNumeric) => {
      const meta = metadata[i],
        locals = new Map(meta.params.map(id => [id, assumeNumeric]));
      for (const [id, slot] of meta.localSlots || []) locals.set(id, numeric(meta.locals.find(x => x.slot === slot)?.value));
      // Only remove facts, including when a declaration has multiple writes.
      for (let round = 0; round <= locals.size; round++) {
        let lost = false;
        walk(heads[i]?.statements, x => {
          if (x.type === 'set_func_variable' && locals.get(String(x.params?.[0])) && !expr(x.params?.[1], locals)) {
            locals.set(String(x.params[0]), false);
            lost = true;
          }
        });
        if (!lost) break;
      }
      return locals;
    };
    const checkWrites = (body, locals) => walk(body, x => {
      if (x.type !== 'set_variable' && x.type !== 'change_variable') return;
      if (typeof x.params?.[0] !== 'string') {
        for (let i = 0; i < flags.length; i++) if (flags[i]) {
          flags[i] = false;
          changed = true;
        }
        return;
      }
      const slot = env.variable(x.params[0]);
      if (flags[slot] && !expr(x.params[1], locals)) {
        flags[slot] = false;
        changed = true;
      }
    });
    for (let i = 0; i < functions.length; i++) {
      if (helpers[i] && !expr(heads[i]?.params?.at(-1), localState(i, true))) {
        helpers[i] = false;
        changed = true;
      }
      checkWrites(heads[i]?.statements, localState(i, false));
    }
    for (const object of project.objects || []) checkWrites(object.script || [], new Map());
    if(exhausted)return flags.map(()=>false);
    if (!changed) return flags;
  }
  // No speculative partially solved type facts on pathological project graphs.
  return flags.map(() => false);
}
