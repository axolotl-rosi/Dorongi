/* 이 파일은 public/eniwanvm/vm-worker.js의 사본입니다.
 * 직접 고치지 마세요 — 원본을 고치고 `node tools/build-extension.mjs`를 다시 돌리세요.
 * 두 벌이 갈라지면 대시보드와 확장이 서로 다른 VM으로 돌게 됩니다. */
/**
 * EniwanVM Worker Thread Implementation (Dorongi VM Worker).
 *
 * 브라우저 Web Worker 및 Node.js worker_threads 환경 모두에서 동작하는 VM 실행기.
 * 메인 스레드는 입력 수집, rAF 스케줄링, WebGL 렌더링에 전념하고,
 * VM Worker는 엔트리 블록 해석, ISA 실행, 산술/물리 연산 및 커맨드 버퍼 생성을 담당한다.
 */

import { EniwanVM, nullSink } from './vm-core.js';

export const CMD_CLEAR = 1;
export const CMD_LINE = 2;
export const CMD_FILL = 3;
export const CMD_STAMP = 4;
export const CMD_TEXT = 5;
export const CMD_SOUND = 6;
export const CMD_COMMIT = 7;
export const CMD_CLONE_LIFECYCLE = 8;
export const CMD_SCENE_CHANGE = 9;

/**
 * Worker 내부에서 VM의 그림 출력을 Transferable TypedArray 버퍼로 수집하는 Sink.
 */
export class WorkerCommandSink {
    constructor(initialCapacity = 16384) {
        this.capacity = initialCapacity;
        this.buffer = new Float64Array(this.capacity);
        this.offset = 0;
        this.commandCount = 0;
        this.texts = [];
        this.sounds = [];
    }

    _ensure(needed) {
        if (this.offset + needed <= this.capacity) return;
        let newCap = this.capacity * 2;
        while (this.offset + needed > newCap) newCap *= 2;
        const next = new Float64Array(newCap);
        next.set(this.buffer.subarray(0, this.offset));
        this.buffer = next;
        this.capacity = newCap;
    }

    clear(keepBackbuffer = false) {
        this._ensure(3);
        const b = this.buffer;
        const o = this.offset;
        b[o] = CMD_CLEAR;
        b[o + 1] = 0;
        b[o + 2] = keepBackbuffer ? 1 : 0;
        this.offset += 3;
        this.commandCount += 1;
    }

    line(x0, y0, x1, y1, w, c, alpha, owner = 0) {
        this._ensure(9);
        const b = this.buffer;
        const o = this.offset;
        b[o] = CMD_LINE;
        b[o + 1] = owner;
        b[o + 2] = x0;
        b[o + 3] = y0;
        b[o + 4] = x1;
        b[o + 5] = y1;
        b[o + 6] = w;
        b[o + 7] = c;
        b[o + 8] = alpha;
        this.offset += 9;
        this.commandCount += 1;
    }

    fill(pts, c, alpha, owner = 0) {
        const count = pts ? pts.length : 0;
        this._ensure(5 + count);
        const b = this.buffer;
        let o = this.offset;
        b[o] = CMD_FILL;
        b[o + 1] = owner;
        b[o + 2] = c;
        b[o + 3] = alpha;
        b[o + 4] = count;
        o += 5;
        for (let i = 0; i < count; i += 1) {
            b[o + i] = pts[i];
        }
        this.offset = o + count;
        this.commandCount += 1;
    }

    stamp(x, y, t, c, alpha, owner = 0) {
        this._ensure(7);
        const b = this.buffer;
        const o = this.offset;
        b[o] = CMD_STAMP;
        b[o + 1] = owner;
        b[o + 2] = x;
        b[o + 3] = y;
        b[o + 4] = t;
        b[o + 5] = c;
        b[o + 6] = alpha;
        this.offset += 7;
        this.commandCount += 1;
    }

    _cloneLifecycle(action, entity, object) {
        this._ensure(4);
        const o=this.offset;
        this.buffer[o]=CMD_CLONE_LIFECYCLE;this.buffer[o+1]=action;
        this.buffer[o+2]=entity;this.buffer[o+3]=object;
        this.offset+=4;this.commandCount++;
    }

    onCloneCreate(entity, object) {this._cloneLifecycle(1,entity,object);}
    onCloneDelete(entity, object) {this._cloneLifecycle(2,entity,object);}
    onSceneChange(previous, next) {
        this._ensure(3);const o=this.offset;
        this.buffer[o]=CMD_SCENE_CHANGE;this.buffer[o+1]=previous;this.buffer[o+2]=next;
        this.offset+=3;this.commandCount++;
    }

    text(s) {
        this.texts.push(s);
    }

    sound(action, src, volume, name, from, dur, owner, speed) {
        this.sounds.push({ action, src, volume, name, from, dur, owner, speed });
    }

    commit(frameSeq = 0, tickSeq = 0) {
        this._ensure(3);
        const b = this.buffer;
        const o = this.offset;
        b[o] = CMD_COMMIT;
        b[o + 1] = frameSeq;
        b[o + 2] = tickSeq;
        this.offset += 3;
        this.commandCount += 1;
    }

    flushTransferable() {
        if (this.offset === 0) {
            return {
                buffer: new Float64Array(0),
                commandCount: 0,
                texts: this.texts.splice(0),
                sounds: this.sounds.splice(0),
            };
        }
        // Exactly-sized slice for clean transfer without leaking trailing unused capacity
        const transfer = this.buffer.slice(0, this.offset);
        const count = this.commandCount;
        this.offset = 0;
        this.commandCount = 0;
        return {
            buffer: transfer,
            commandCount: count,
            texts: this.texts.splice(0),
            sounds: this.sounds.splice(0),
        };
    }
}

/**
 * Worker State Manager.
 */
export class WorkerVMController {
    constructor(postMessageFn) {
        this.postMessage = postMessageFn;
        this.vm = null;
        this.sink = new WorkerCommandSink();
        this.program = null;
        this.frameSeq = 0;
    }

    handleMessage(msg) {
        if (!msg || !msg.type) return;
        switch (msg.type) {
            case 'INIT_PROGRAM': {
                this.program = msg.program;
                this.sink = new WorkerCommandSink();
                this.vm = new EniwanVM(this.program, {
                    sink: this.sink,
                    ...(msg.options || {}),
                    dutCompatibility: msg.dutCompatibility ?? msg.options?.dutCompatibility,
                    dutStartupProbeOnly: msg.dutStartupProbeOnly ?? msg.options?.dutStartupProbeOnly,
                    resourcesReady: msg.resourcesReady ?? msg.options?.resourcesReady,
                });
                if (typeof msg.dutCompatibility === 'boolean') this.vm.dutCompatibility = msg.dutCompatibility;
                this.vm.dutStartupProbeOnly = this.vm.dutCompatibility && this.vm.dutStartupProbeOnly;
                if (msg.computeLevel) this.vm.computeLevel = msg.computeLevel;
                if (msg.stepBudget) this.vm.maxStepsPerTick = msg.stepBudget;
                if (msg.tickMultiplier) this.vm.tickMultiplier = msg.tickMultiplier;
                this.postMessage({ type: 'INIT_OK' });
                break;
            }

            case 'SET_OPTIONS': {
                if (!this.vm) return;
                if (msg.resetClock) this.vm.lastNowMs = -1;
                if (typeof msg.dutCompatibility === 'boolean') { this.vm.dutCompatibility = msg.dutCompatibility; this.vm.dutStartupProbeOnly = false; }
                if (typeof msg.dutStartupProbeOnly === 'boolean') this.vm.dutStartupProbeOnly = msg.dutStartupProbeOnly;
                if (msg.computeLevel) this.vm.computeLevel = msg.computeLevel;
                if (msg.stepBudget) this.vm.maxStepsPerTick = msg.stepBudget;
                if (msg.tickMultiplier) this.vm.tickMultiplier = msg.tickMultiplier;
                if (typeof msg.dororongMode === 'boolean') this.dororongMode = msg.dororongMode;
                if (typeof msg.axolotlMode === 'boolean') this.vm.axolotlMode = msg.axolotlMode;
                if (typeof msg.preserveLoopYield === 'boolean') this.vm.preserveLoopYield = msg.preserveLoopYield;
                break;
            }

            case 'INPUT_FRAME': {
                if (!this.vm) return;
                if (msg.host) this.vm.setHost(msg.host);
                if (msg.deltas) {
                    this.vm.pushHostDelta(
                        msg.deltas.deltaX || 0,
                        msg.deltas.deltaY || 0,
                        msg.deltas.wheel || 0,
                        msg.deltas.wheelX || 0,
                    );
                }
                if (msg.keys && Array.isArray(msg.keys)) {
                    for (const { code, down } of msg.keys) {
                        this.vm.setKey(code, down);
                    }
                }
                break;
            }
            case 'SET_VARIABLE': {
                if (this.vm) this.vm.setVariable(msg.name, msg.value, msg.entity);
                break;
            }

            case 'ADVANCE_TO': {
                if (!this.vm) return;
                this.frameSeq += 1;
                const nowMs = msg.nowMs;
                const catchUpTicks = msg.catchUpTicks || 8;
                const frameWorkMs = msg.frameWorkMs || 12;
                const stopAfterComplete = msg.stopAfterComplete !== false;
                const runAhead = msg.runAhead === true;

                const ticksRan = this.vm.advance(
                    nowMs,
                    catchUpTicks,
                    frameWorkMs,
                    stopAfterComplete,
                    null,
                    runAhead,
                );

                this.sink.commit(this.frameSeq, this.vm.stats.ticks);
                const flushed = this.sink.flushTransferable();

                const response = {
                    type: 'FRAME_READY',
                    frameSeq: this.frameSeq,
                    ticksRan,
                    tickInProgress: Boolean(this.vm.tickInProgress),
                    totalTicks: this.vm.stats.ticks,
                    liveThreads: this.vm.liveThreads,
                    overruns: this.vm.stats.overruns,
                    commands: flushed.buffer,
                    commandCount: flushed.commandCount,
                    texts: flushed.texts,
                    sounds: flushed.sounds,
                    vmTexts: this.vm.texts,
                    hostWrites: this.vm.applyHostWrites ? this.vm.applyHostWrites() : null,
                };

                // Transfer the Float64Array buffer for zero-copy performance
                if (flushed.buffer.buffer) {
                    this.postMessage(response, [flushed.buffer.buffer]);
                } else {
                    this.postMessage(response);
                }
                break;
            }

            case 'RESET': {
                if (this.vm) this.vm.reset();
                this.sink = new WorkerCommandSink();
                if (this.vm) this.vm.sink = this.sink;
                this.postMessage({ type: 'RESET_OK' });
                break;
            }

            case 'WAKE': {
                if (this.vm && msg.event) {
                    this.vm.wake(msg.event, msg.owner ?? -1, msg.param ?? 0);
                }
                break;
            }

            default:
                break;
        }
    }
}

// ── Environment Binding (Web Worker vs Node.js worker_threads) ────────────────
const isWebWorker = typeof self !== 'undefined' && typeof self.postMessage === 'function' && typeof window === 'undefined';

if (isWebWorker) {
    const controller = new WorkerVMController((data, transfer) => {
        if (transfer && transfer.length) self.postMessage(data, transfer);
        else self.postMessage(data);
    });
    self.onmessage = (e) => controller.handleMessage(e.data);
} else if (typeof process !== 'undefined' && process.versions && process.versions.node) {
    try {
        const { isMainThread, parentPort } = await import('node:worker_threads');
        if (!isMainThread && parentPort) {
            const controller = new WorkerVMController((data, transfer) => {
                if (transfer && transfer.length) parentPort.postMessage(data, transfer);
                else parentPort.postMessage(data);
            });
            parentPort.on('message', (msg) => controller.handleMessage(msg));
        }
    } catch {
        // Not in worker thread or import failed
    }
}

