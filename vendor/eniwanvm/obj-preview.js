/* 이 파일은 public/eniwanvm/obj-preview.js의 사본입니다.
 * 직접 고치지 마세요 — 원본을 고치고 `node tools/build-extension.mjs`를 다시 돌리세요.
 * 두 벌이 갈라지면 대시보드와 확장이 서로 다른 VM으로 돌게 됩니다. */
/* GPU interaction preview for large Entry OBJ viewers.
 *
 * The original block program remains authoritative.  While it spends several
 * frames rebuilding and depth-sorting thousands of faces, this renderer draws
 * the same bundled OBJ directly from a static VBO so pointer drag remains
 * visually continuous. Immutable bundled OBJ data can keep this VBO as the
 * final presentation; projects that mutate the OBJ list use the ordinary VM
 * renderer instead so dynamic geometry remains authoritative.
 */

import {
    INSTR_WORDS, OP_LISTSET, OP_LISTPUSH, OP_LISTINS, OP_LISTDEL, OP_LISTCLEAR,
    OP_LISTSET_LL, OP_LISTGET, OP_LISTGET_L, OP_STOREVAR,
} from './isa.js';

const LIST_MUTATIONS = new Set([
    OP_LISTSET, OP_LISTPUSH, OP_LISTINS, OP_LISTDEL, OP_LISTCLEAR, OP_LISTSET_LL,
]);

function listIsWritten(program, listIndex) {
    const code = program?.code;
    if (!code || listIndex < 0) return false;
    for (let offset = 0; offset < code.length; offset += INSTR_WORDS) {
        if (LIST_MUTATIONS.has(code[offset]) && code[offset + 1] === listIndex) return true;
    }
    return false;
}

export function objModelScales(program, count) {
    const defaults = () => Array.from({ length: count }, () => 1);
    const index = program.lists.findIndex(list => list.name === 'size');
    const sizes = program.lists[index]?.initial;
    if (index < 0 || listIsWritten(program, index) || sizes?.length !== count
        || !sizes.every(value => Number.isFinite(Number(value)) && Number(value) > 0)) return defaults();
    const slots = new Set(program.vars.flatMap((v, i) => v.name === 'size' ? [i] : []));
    // Confirm this is the model transform's scale input, not an unrelated UI list.
    for (let p = 0; p + 7 < program.code.length; p += INSTR_WORDS) {
        if ((program.code[p] === OP_LISTGET || program.code[p] === OP_LISTGET_L)
            && program.code[p + 2] === index && program.code[p + 4] === OP_STOREVAR
            && slots.has(program.code[p + 5]) && program.code[p + 6] === program.code[p + 1]) return sizes.map(Number);
    }
    return defaults();
}

const shader = (gl, type, source) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, source);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s));
    return s;
};

const makeProgram = (gl, vs, fs) => {
    const p = gl.createProgram();
    gl.attachShader(p, shader(gl, gl.VERTEX_SHADER, vs));
    gl.attachShader(p, shader(gl, gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p));
    return p;
};

function parseMaterials(text) {
    const out = new Map();
    let name = '';
    const tokens = String(text || '').trim().split(/\s+/);
    for (let i = 0; i < tokens.length; i += 1) {
        if (tokens[i] === 'newmtl') name = tokens[++i] || '';
        else if (name && tokens[i] === 'Kd') {
            const c = [Number(tokens[++i]), Number(tokens[++i]), Number(tokens[++i])];
            out.set(name, [c[0] || 0.65, c[1] || 0.65, c[2] || 0.65]);
        }
    }
    return out;
}

export function parseObj(text, materials, normalizationSpan = 0, sourceScale = 1) {
    const vertices = [];
    const triangles = [];
    let material = [0.58, 0.62, 0.66];
    // Entry list items flatten line breaks to spaces. Parse OBJ directives as
    // tokens so both ordinary files and flattened project data work.
    const tokens = String(text || '').trim().split(/\s+/);
    const directive = new Set(['v', 'vn', 'vt', 'f', 'usemtl', 'mtllib', 'g', 'o', 's', '#']);
    for (let i = 0; i < tokens.length; i += 1) {
        const token = tokens[i];
        if (token === 'v') {
            vertices.push([Number(tokens[++i]) || 0, Number(tokens[++i]) || 0, Number(tokens[++i]) || 0]);
        } else if (token === 'vn') i += 3;
        else if (token === 'vt') i += 2;
        else if (token === 'usemtl') {
            material = materials.get(tokens[++i]) || material;
        } else if (token === 'mtllib' || token === 'g' || token === 'o' || token === 's') {
            // A group declaration is allowed to have no name (`g` followed by
            // the next `v`).  Entry stores imported OBJ files as one flattened
            // list item, so blindly consuming one token here dropped that
            // vertex.  The error accumulated at every anonymous group and
            // produced the characteristic twisted faces in the 360/12k models.
            if (i + 1 < tokens.length && !directive.has(tokens[i + 1])) i += 1;
        } else if (token === 'f') {
            const values = [];
            while (i + 1 < tokens.length && !directive.has(tokens[i + 1])) values.push(tokens[++i]);
            const face = values.map((value) => {
                const n = Number(value.split('/')[0]);
                return n < 0 ? vertices.length + n : n - 1;
            });
            for (let i = 1; i + 1 < face.length; i += 1) {
                triangles.push([face[0], face[i], face[i + 1], material]);
            }
        }
    }
    if (!vertices.length || !triangles.length) return null;
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const p of vertices) for (let i = 0; i < 3; i += 1) {
        lo[i] = Math.min(lo[i], p[i]); hi[i] = Math.max(hi[i], p[i]);
    }
    const center = lo.map((v, i) => (v + hi[i]) * 0.5);
    const modelScale = Number.isFinite(Number(sourceScale)) && Number(sourceScale) > 0 ? Number(sourceScale) : 1;
    const span = (Math.max(...hi.map((v, i) => v - lo[i])) || 1) * modelScale;
    const displaySpan = Math.max(span, Number(normalizationSpan) || 0) || 1;
    const data = new Float32Array(triangles.length * 18);
    let o = 0;
    for (const [ia, ib, ic, color] of triangles) {
        const a = vertices[ia], b = vertices[ib], c = vertices[ic];
        if (!a || !b || !c) continue;
        const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
        const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const nl = Math.hypot(nx, ny, nz) || 1;
        const shade = Math.max(0.28, Math.min(1.08,
            0.55 + 0.45 * ((nx * 0.35 + ny * 0.75 + nz * 0.55) / nl)));
        for (const p of [a, b, c]) {
            data[o++] = (p[0] - center[0]) * modelScale * 2.25 / displaySpan;
            data[o++] = (p[1] - center[1]) * modelScale * 2.25 / displaySpan;
            data[o++] = (p[2] - center[2]) * modelScale * 2.25 / displaySpan;
            data[o++] = Math.min(1, color[0] * shade);
            data[o++] = Math.min(1, color[1] * shade);
            data[o++] = Math.min(1, color[2] * shade);
        }
    }
    return { data: o === data.length ? data : data.slice(0, o), span };
}

const CAMERA_VARS = /^(?:eye[xyz]|cam(?:era)?[xyz]|az|el|pan|fov|viewgen)$/i;

export class ObjPreviewRenderer {
    static supports(program) {
        if (!program) return false;
        const listIndex = program?.lists?.findIndex((x) => x.name === 'obj') ?? -1;
        if (listIndex < 0) return false;
        const list = program?.lists?.[listIndex];
        const hasObjFormat = Boolean(list?.initial?.some((x) => /(?:^|\s)v\s/.test(String(x))
            && /(?:^|\s)f\s/.test(String(x))) && !listIsWritten(program, listIndex));
        if (!hasObjFormat) return false;

        // This VBO carries positions and flat colours, not UVs or sampled pixel
        // textures. An immutable OBJ alone does not prove equivalent rendering:
        // textured viewers also own fill/texture toggles and their drag path.
        // Keep those projects entirely on the authoritative VM renderer rather
        // than overlaying its raster output on an unrelated flat-colour mesh.
        // Check every model, not only the initially selected one.
        const hasPixelTextures = program.lists.some((entry) =>
            String(entry.name).trim().toLowerCase() === 'texture'
            && entry.initial?.some((value) => String(value ?? '').trim().length > 0));
        if (hasPixelTextures) return false;

        // 카메라 조작 변수나 시점 변수가 있는 프로젝트(예: OBJ Room 1인칭 탐색 엔진)는
        // 자체 카메라 투영 로직을 가지므로 범용 고정 궤도 프리뷰 셰이더로 덮어쓰지 않는다.
        const hasCameraVars = (program?.vars || []).some((v) => CAMERA_VARS.test(String(v?.name ?? '').trim()));
        if (hasCameraVars) return false;

        // 키보드 조작으로 시점/위치를 이동하는 작품도 고정 궤도 뷰어가 아니므로 배제
        if (program?.usesKeys) return false;

        // 모델 선택 변수 `obj`가 없는 임의의 3D 프로젝트는 순수 정적 모델 뷰어가 아니므로 배제
        const hasObjVar = (program?.vars || []).some((v) => v?.name === 'obj');
        if (!hasObjVar) return false;

        return true;
    }

    constructor(gl, program) {
        this.gl = gl;
        this.programData = program;
        this.objListIndex = program.lists.findIndex((x) => x.name === 'obj');
        this.objVarIndex = program.vars.findIndex((x) => x.name === 'obj');
        const mtl = program.lists.find((x) => x.name === 'mtl')?.initial?.[0] || '';
        this.materials = parseMaterials(mtl);
        const initialObjects = program.lists[this.objListIndex]?.initial || [];
        this.modelScales = objModelScales(program, initialObjects.length);
        // Keep one camera scale across the selector.  Normalising every model
        // independently made the tiny 1-4 presets jump to full-screen size.
        this.cachedBuffers = initialObjects.map((source, i) => parseObj(source, this.materials, 0, this.modelScales[i]));
        this.normalizationSpan = this.cachedBuffers.reduce((largest, parsed) => Math.max(largest, parsed?.span || 0), 0);
        for (const parsed of this.cachedBuffers) {
            if (!parsed) continue;
            const ratio = parsed.span / (this.normalizationSpan || 1);
            for (let i = 0; i < parsed.data.length; i += 6) {
                parsed.data[i] *= ratio; parsed.data[i + 1] *= ratio; parsed.data[i + 2] *= ratio;
            }
        }
        this.selected = -1;
        this.vertexCount = 0;
        this.yaw = -0.45;
        this.pitch = -0.32;
        this.lastX = 0;
        this.lastY = 0;
        this.pressX = 0;
        this.pressY = 0;
        this.pressed = false;
        this.dragging = false;
        // A VM tick can span several requestAnimationFrame callbacks. Once
        // its OBJ presentation functions are replaced, keep replacing them
        // until that same logical tick ends.
        this.suppressionActiveForTick = false;
        this.awaitingCleanFrame = false;
        this.lastAdvanceSuppressed = false;
        // An immutable bundled OBJ list can keep its VBO as the final visual
        // result. Handing it back to the project's pen reconstruction exposed
        // only outlines even though all 11,566 faces were already in this VBO.
        this.retainedPresentation = !listIsWritten(program, this.objListIndex);
        // The preview may replace only the expensive presentation pass while a
        // real drag is in progress.  Recursive OBJ list transforms and pen
        // rasterisation are recomputed by the authoritative VM after release.
        // Keeping this set on the preview makes the optimisation unavailable
        // to ordinary projects.
        const geometryLists = new Set(program.lists.flatMap((list, i) =>
            /^(?:vertex[XYZUV]|f3|ft|fn|texture|num|z)$/.test(list.name) ? [i] : []));
        this.suppressedNativeIndexes = new Set(program.functions.flatMap((fn, index) => {
            const source = fn.nativeSource || '';
            const isObjPresentationPass = fn.nativeRecursive && fn.nativeReadsHostOrInput === false
                && fn.nativeReadLists?.some(i => geometryLists.has(i))
                && (source.includes('_nativePen') || source.includes('_nativeLocate'));
            return isObjPresentationPass ? [index] : [];
        }));
        this.modelPenDirty = true;
        this.buffer = gl.createBuffer();
        this.program = makeProgram(gl,
            'attribute vec3 aPos;attribute vec3 aColor;uniform vec2 uTurn;uniform float uAspect;varying vec3 vColor;void main(){float cy=cos(uTurn.x),sy=sin(uTurn.x),cx=cos(uTurn.y),sx=sin(uTurn.y);vec3 p=vec3(aPos.x*cy+aPos.z*sy,aPos.y,-aPos.x*sy+aPos.z*cy);p=vec3(p.x,p.y*cx-p.z*sx,p.y*sx+p.z*cx);float z=p.z+3.5;gl_Position=vec4(p.x*4.2/uAspect,p.y*4.2,z-0.22,z);vColor=aColor;}',
            'precision mediump float;varying vec3 vColor;void main(){gl_FragColor=vec4(vColor,1.0);}');
        this.aPos = gl.getAttribLocation(this.program, 'aPos');
        this.aColor = gl.getAttribLocation(this.program, 'aColor');
        this.uTurn = gl.getUniformLocation(this.program, 'uTurn');
        this.uAspect = gl.getUniformLocation(this.program, 'uAspect');
    }

    notifyPenCleared() {
        if (this.retainedPresentation || this.suppressionActiveForTick || this.dragging) {
            this.modelPenDirty = false;
        }
    }

    setPointer(x, y, down) {
        if (down && !this.pressed) {
            this.pressX = x;
            this.pressY = y;
            this.lastX = x;
            this.lastY = y;
            this.pressed = true;
            this.dragging = false;
            return;
        }
        if (down && this.pressed) {
            const dx = x - this.pressX;
            const dy = y - this.pressY;
            // A press is still a click until the pointer has moved far enough.
            // This keeps pen-drawn project buttons and object-click hats under
            // VM ownership instead of turning every click into a camera drag.
            if (!this.dragging && (dx * dx + dy * dy) >= 25) {
                this.dragging = true;
                this.lastX = this.pressX;
                this.lastY = this.pressY;
            }
            if (this.dragging) {
                this.yaw += (x - this.lastX) * 0.012;
                this.pitch = Math.max(-1.35, Math.min(1.35, this.pitch - (y - this.lastY) * 0.012));
            }
        }
        this.lastX = x;
        this.lastY = y;
        if (!down) {
            const completedDrag = this.dragging;
            this.pressed = false;
            this.dragging = false;
            // Drag frames use only the retained GPU mesh. Do not expose the old
            // or partially rebuilt pen framebuffer on release; keep the preview
            // until one ordinary logical tick has produced a complete frame.
            if (completedDrag && !this.retainedPresentation) this.awaitingCleanFrame = true;
        }
    }

    /** Run a control tick while replacing only OBJ presentation functions. */
    withPresentationSuppressed(vm, callback) {
        const canSuppress = this.suppressedNativeIndexes.size > 0;
        const suppress = canSuppress && (this.retainedPresentation
            || this.dragging || this.suppressionActiveForTick);
        const ticksBefore = Number(vm?.stats?.ticks || 0);
        this.lastAdvanceSuppressed = suppress;
        if (!suppress) {
            this.modelPenDirty = true;
            const result = callback();
            const completedCleanTick = !vm.tickInProgress
                && Number(vm?.stats?.ticks || 0) > ticksBefore;
            if (this.awaitingCleanFrame && completedCleanTick) this.awaitingCleanFrame = false;
            return result;
        }

        this.suppressionActiveForTick = true;
        const saved = [];
        const noOp = { instructionCount: 0, run: () => 0 };
        const active = new Set((vm.nativeContinuations || []).filter(Boolean).map(c => c.functionIndex));
        for (const index of this.suppressedNativeIndexes) {
            // Do not replace a function whose generator is already suspended.
            // Let that bounded continuation finish instead of corrupting its row.
            if (active.has(index)) continue;
            const native = vm.nativeFunctions[index];
            if (!native) continue;
            saved.push([index, native, vm.nativeRunners?.[index]]);
            vm.nativeFunctions[index] = noOp;
            if (vm.nativeRunners) vm.nativeRunners[index] = noOp.run;
        }
        try {
            return callback();
        } finally {
            for (const [index, native, runner] of saved) {
                vm.nativeFunctions[index] = native;
                if (vm.nativeRunners) vm.nativeRunners[index] = runner;
            }
            if (!vm.tickInProgress) {
                this.suppressionActiveForTick = false;
                // A suppressed tick never becomes the visible Entry frame.
                // Keep the GPU image until one complete ordinary tick has
                // rebuilt the authoritative pen layer after release.
                this.awaitingCleanFrame = !this.retainedPresentation;
            }
        }
    }

    needsPreview(vm = null) {
        return Boolean(this.retainedPresentation || this.dragging
            || this.suppressionActiveForTick || this.awaitingCleanFrame);
    }

    sync(vm) {
        const raw = this.objVarIndex >= 0
            ? (vm.varTag[this.objVarIndex] ? Number(vm.varStr[this.objVarIndex]) : vm.varNum[this.objVarIndex])
            : 1;
        const list = vm.lists[this.objListIndex] || this.programData.lists[this.objListIndex].initial;
        const index = Math.max(0, Math.min(list.length - 1, Math.round(Number(raw) || 1) - 1));
        if (index === this.selected) return;
        let parsed = this.cachedBuffers?.[index];
        if (!parsed) {
            parsed = parseObj(list[index], this.materials, this.normalizationSpan, this.modelScales[index]);
            if (this.cachedBuffers) this.cachedBuffers[index] = parsed;
        }
        if (!parsed) return;
        const data = parsed.data;
        this.selected = index;
        this.vertexCount = data.length / 6;
        const gl = this.gl;
        gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    }

    render(vm, width, height, force = false, viewport = null) {
        if (!this.dragging && !force) return null;
        this.sync(vm);
        if (!this.vertexCount) return null;
        const gl = this.gl;
        const vp = viewport || { x: 0, y: 0, w: width, h: height };
        gl.disable(gl.SCISSOR_TEST);
        gl.viewport(vp.x, vp.y, vp.w, vp.h);
        gl.clearColor(1, 1, 1, 1);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(gl.LEQUAL);
        gl.disable(gl.BLEND);
        gl.disable(gl.CULL_FACE);
        gl.useProgram(this.program);
        gl.uniform2f(this.uTurn, this.yaw, this.pitch);
        gl.uniform1f(this.uAspect, vp.w / Math.max(1, vp.h));
        gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
        gl.enableVertexAttribArray(this.aPos);
        gl.vertexAttribPointer(this.aPos, 3, gl.FLOAT, false, 24, 0);
        gl.enableVertexAttribArray(this.aColor);
        gl.vertexAttribPointer(this.aColor, 3, gl.FLOAT, false, 24, 12);
        gl.drawArrays(gl.TRIANGLES, 0, this.vertexCount);
        return { vertices: this.vertexCount, triangles: this.vertexCount / 3, drawCalls: 1 };
    }

    dispose() {
        this.gl.deleteBuffer(this.buffer);
        this.gl.deleteProgram(this.program);
    }
}

