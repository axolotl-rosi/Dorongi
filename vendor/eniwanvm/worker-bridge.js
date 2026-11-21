/* 이 파일은 public/eniwanvm/worker-bridge.js의 사본입니다.
 * 직접 고치지 마세요 — 원본을 고치고 `node tools/build-extension.mjs`를 다시 돌리세요.
 * 두 벌이 갈라지면 대시보드와 확장이 서로 다른 VM으로 돌게 됩니다. */
/**
 * Worker VM Bridge (Dorongi VM Worker Bridge).
 *
 * 메인 스레드와 VM Worker 간의 통신, 버퍼 수신 및 렌더 커맨드 재생(replay)을 담당한다.
 * feature flag(workerVm: true)가 켜졌을 때만 동작하며,
 * 비활성화 상태에서는 기존 main-thread EniwanVM이 사용된다.
 */

import {
    CMD_CLEAR,
    CMD_LINE,
    CMD_FILL,
    CMD_STAMP,
    CMD_TEXT,
    CMD_SOUND,
    CMD_COMMIT,
    CMD_CLONE_LIFECYCLE, CMD_SCENE_CHANGE,
} from './vm-worker.js';

export {
    CMD_CLEAR,
    CMD_LINE,
    CMD_FILL,
    CMD_STAMP,
    CMD_TEXT,
    CMD_SOUND,
    CMD_COMMIT,
    CMD_CLONE_LIFECYCLE, CMD_SCENE_CHANGE,
};

/**
 * Worker에서 넘어온 Transferable Float64Array 커맨드 버퍼를 대상 sink로 재생한다.
 */
export function replayCommandStream(buffer, targetSink) {
    if (!buffer || buffer.length === 0 || !targetSink) return 0;
    let o = 0;
    const len = buffer.length;
    let count = 0;

    while (o < len) {
        const cmd = buffer[o];
        switch (cmd) {
            case CMD_CLEAR: {
                const keepBackbuffer = buffer[o + 2] === 1;
                targetSink.clear(keepBackbuffer);
                o += 3;
                count += 1;
                break;
            }
            case CMD_LINE: {
                const owner = buffer[o + 1];
                const x0 = buffer[o + 2];
                const y0 = buffer[o + 3];
                const x1 = buffer[o + 4];
                const y1 = buffer[o + 5];
                const w = buffer[o + 6];
                const c = buffer[o + 7];
                const alpha = buffer[o + 8];
                targetSink.line(x0, y0, x1, y1, w, c, alpha, owner);
                o += 9;
                count += 1;
                break;
            }
            case CMD_FILL: {
                const owner = buffer[o + 1];
                const c = buffer[o + 2];
                const alpha = buffer[o + 3];
                const ptCount = buffer[o + 4];
                const pts = [];
                const ptStart = o + 5;
                for (let i = 0; i < ptCount; i += 1) {
                    pts.push(buffer[ptStart + i]);
                }
                targetSink.fill(pts, c, alpha, owner);
                o = ptStart + ptCount;
                count += 1;
                break;
            }
            case CMD_STAMP: {
                const owner = buffer[o + 1];
                const x = buffer[o + 2];
                const y = buffer[o + 3];
                const t = buffer[o + 4];
                const c = buffer[o + 5];
                const alpha = buffer[o + 6];
                targetSink.stamp(x, y, t, c, alpha, owner);
                o += 7;
                count += 1;
                break;
            }
            case CMD_COMMIT: {
                o += 3;
                count += 1;
                break;
            }
            case CMD_CLONE_LIFECYCLE: {
                const action=buffer[o+1],entity=buffer[o+2],object=buffer[o+3];
                if(action===1) targetSink.onCloneCreate?.(entity,object);
                else if(action===2) targetSink.onCloneDelete?.(entity,object);
                o+=4;count++;break;
            }
            case CMD_SCENE_CHANGE:
                targetSink.onSceneChange?.(buffer[o+1],buffer[o+2]);
                o+=3;count++;break;
            default:
                // Unknown command - abort stream to avoid corrupt reads
                return count;
        }
    }
    return count;
}

export class WorkerVMClient {
    /**
     * @param {Worker|object} workerOrController
     * @param {{onFrameReady?: function, onError?: function}} options
     */
    constructor(workerOrController, options = {}) {
        this.worker = workerOrController;
        this.options = options;
        this.ready = false;
        this.pendingAdvance = null;
        this.lastFrameReady = null;

        if (typeof this.worker.addEventListener === 'function') {
            this.worker.addEventListener('message', (e) => this._onMessage(e.data));
            this.worker.addEventListener('error', (err) => this._onError(err));
        } else if (typeof this.worker.on === 'function') {
            // Node.js worker_threads
            this.worker.on('message', (data) => this._onMessage(data));
            this.worker.on('error', (err) => this._onError(err));
        }
    }

    _onMessage(msg) {
        if (!msg) return;
        if (msg.type === 'INIT_OK') {
            this.ready = true;
            if (this.pendingInit) {
                const resolve = this.pendingInit;
                this.pendingInit = null;
                resolve(msg);
            }
        } else if (msg.type === 'FRAME_READY') {
            this.lastFrameReady = msg;
            if (this.pendingAdvance) {
                const resolve = this.pendingAdvance;
                this.pendingAdvance = null;
                resolve(msg);
            }
            if (typeof this.options.onFrameReady === 'function') {
                this.options.onFrameReady(msg);
            }
        }
    }

    _onError(err) {
        if (typeof this.options.onError === 'function') {
            this.options.onError(err);
        }
    }

    post(type, data = {}, transfer = []) {
        const payload = { type, ...data };
        if (typeof this.worker.postMessage === 'function') {
            if (transfer && transfer.length) {
                this.worker.postMessage(payload, transfer);
            } else {
                this.worker.postMessage(payload);
            }
        }
    }

    initProgram(program, options = {}) {
        this.ready = false;
        return new Promise((resolve) => {
            this.pendingInit = resolve;
            this.post('INIT_PROGRAM', { program, ...options });
        });
    }

    sendInput(host, deltas = null, keys = null) {
        this.post('INPUT_FRAME', { host, deltas, keys });
    }

    setVariable(name, value, entity = undefined) {
        this.post('SET_VARIABLE', { name, value, entity });
    }

    advance(nowMs, { catchUpTicks = 8, frameWorkMs = 12, stopAfterComplete = true, runAhead = false } = {}) {
        return new Promise((resolve) => {
            this.pendingAdvance = resolve;
            this.post('ADVANCE_TO', { nowMs, catchUpTicks, frameWorkMs, stopAfterComplete, runAhead });
        });
    }

    reset() {
        this.post('RESET');
    }

    wake(event, owner = -1, param = 0) {
        this.post('WAKE', { event, owner, param });
    }

    terminate() {
        if (typeof this.worker.terminate === 'function') {
            this.worker.terminate();
        }
    }
}
