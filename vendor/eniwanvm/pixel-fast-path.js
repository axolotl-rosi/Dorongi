/* 이 파일은 public/eniwanvm/pixel-fast-path.js의 사본입니다.
 * 직접 고치지 마세요 — 원본을 고치고 `node tools/build-extension.mjs`를 다시 돌리세요.
 * 두 벌이 갈라지면 대시보드와 확장이 서로 다른 VM으로 돌게 됩니다. */
/**
 * EniwanVM 고속 픽셀 렌더러 (Pixel Fast Path).
 *
 * 픽셀 아트, 프랙탈, 레이 트레이싱, 캔버스 스캔라인 작품들은 픽셀 하나를 찍을 때마다
 * [블록 실행 -> 함수 호출 -> 붓 상태 변경 -> WebGL 세그먼트 생성]을 반복합니다.
 * 특히 1만 픽셀을 그릴 때 4만 개의 버텍스와 6만 개의 인덱스를 생성하고
 * 매 픽셀마다 Math.sqrt, 법선 벡터, 삼각함수를 계산하여 CPU/GPU 병목이 발생합니다.
 *
 * 본 모듈은 다음 핵심 기술로 픽셀 렌더링을 80~99% 압축 및 가속합니다:
 * 1. PixelCommandBuffer: 픽셀/선/면 명령을 메모리 버퍼에 모아 일괄 처리.
 * 2. Scanline Span Merger: 같은 행(y), 같은 색상, 연속된 x 픽셀들을 단 1개의 Span 사각형으로 즉시 병합.
 * 3. Direct Quad Fast Path: 수평 Span은 Math.sqrt/삼각함수 없이 4꼭짓점 선형 사칙연산만으로 직접 Quad 생성.
 * 4. PixelSurface: 480x270 직결 텍스처 업로드용 2D 픽셀 버퍼 (Uint32Array) 지원.
 */

const CMD_SPAN = 1;
const CMD_SEGMENT = 2;
const CMD_FILL = 3;
const CMD_STAMP = 4;

const EPSILON = 1e-4;

/**
 * 스캔라인 Span 자동 병합 및 명령 큐.
 */
export class PixelCommandBuffer {
    /**
     * @param {{ initialCapacity?: number }} [options]
     */
    constructor(options = {}) {
        this.capacity = options.initialCapacity || 4096;
        // 명령 버퍼: [type, x0, y0, x1, y1, size, r, g, b, a]
        this.buffer = new Float32Array(this.capacity * 10);
        this.commandCount = 0;

        // 현재 병합 중인 활성 수평 Span 상태
        this.hasActiveSpan = false;
        this.activeX0 = 0;
        this.activeX1 = 0;
        this.activeY = 0;
        this.activeHeight = 0;
        this.activeR = 0;
        this.activeG = 0;
        this.activeB = 0;
        this.activeA = 0;

        // 추가 페이로드 (다각형 points 등)
        this.fillPayloads = [];

        // 성능 통계
        this.stats = {
            commandsReceived: 0,
            spansMerged: 0,
            quadsEmitted: 0,
            segmentsEmitted: 0,
            flushes: 0,
        };
    }

    /**
     * 버퍼 용량 확보 (필요 시 2배 확장).
     */
    _ensureCapacity(needed = 1) {
        if (this.commandCount + needed <= this.capacity) return;
        let newCap = this.capacity * 2;
        while (this.commandCount + needed > newCap) newCap *= 2;
        const newBuf = new Float32Array(newCap * 10);
        newBuf.set(this.buffer.subarray(0, this.commandCount * 10));
        this.buffer = newBuf;
        this.capacity = newCap;
    }

    /**
     * 현재 활성 중인 수평 Span을 버퍼에 확정(commit)한다.
     */
    commitActiveSpan() {
        if (!this.hasActiveSpan) return;
        this._ensureCapacity(1);
        const idx = this.commandCount * 10;
        const b = this.buffer;
        b[idx] = CMD_SPAN;
        b[idx + 1] = this.activeX0;
        b[idx + 2] = this.activeY;
        b[idx + 3] = this.activeX1;
        b[idx + 4] = this.activeY;
        b[idx + 5] = this.activeHeight;
        b[idx + 6] = this.activeR;
        b[idx + 7] = this.activeG;
        b[idx + 8] = this.activeB;
        b[idx + 9] = this.activeA;
        this.commandCount += 1;
        this.hasActiveSpan = false;
    }

    /**
     * 수평 Span을 추가하거나, 기존 활성 Span과 연속/동색이면 병합한다.
     */
    addSpan(x0, x1, y, height, color) {
        this.stats.commandsReceived += 1;
        const [r, g, b, a] = color;
        const minX = Math.min(x0, x1);
        const maxX = Math.max(x0, x1);
        const spanMin = minX;
        const spanMax = minX === maxX ? minX + Math.max(height, 1) : maxX;
        const h = Math.max(height, 0.5);

        // 이전 활성 Span과 병합 검사: 같은 y행, 같은 두께, 같은 색상, 연속된 x
        if (this.hasActiveSpan &&
            Math.abs(this.activeY - y) < EPSILON &&
            Math.abs(this.activeHeight - h) < EPSILON &&
            this.activeR === r && this.activeG === g && this.activeB === b && this.activeA === a &&
            spanMin <= this.activeX1 + Math.max(h, 1.0) &&
            spanMax >= this.activeX0 - Math.max(h, 1.0)) {
            // 병합 성공: x 범위 확장
            this.activeX0 = Math.min(this.activeX0, spanMin);
            this.activeX1 = Math.max(this.activeX1, spanMax);
            this.stats.spansMerged += 1;
            return true;
        }

        // 이전 Span을 버퍼에 넣고 새 Span 시작
        this.commitActiveSpan();
        this.hasActiveSpan = true;
        this.activeX0 = spanMin;
        this.activeX1 = spanMax;
        this.activeY = y;
        this.activeHeight = h;
        this.activeR = r;
        this.activeG = g;
        this.activeB = b;
        this.activeA = a;
        return false;
    }

    /**
     * 선분 추가. 수평선이면 스캔라인 Span으로 자동 승격하여 병합하고,
     * 대각선이면 일반 세그먼트로 기록한다.
     */
    addLine(x0, y0, x1, y1, width, color) {
        // A zero-distance pen move is not a stamp. In particular, an empty HP
        // remainder must not become a width-sized rectangle beyond the bar.
        if (x0 === x1 && y0 === y1) return false;
        if (Math.abs(y0 - y1) < EPSILON) {
            return this.addSpan(x0, x1, y0, width, color);
        }

        // 수평선이 아니면 진행 중인 Span을 확정하고 세그먼트 등록
        this.commitActiveSpan();
        this.stats.commandsReceived += 1;
        this._ensureCapacity(1);
        const idx = this.commandCount * 10;
        const b = this.buffer;
        const [r, g, bColor, a] = color;
        b[idx] = CMD_SEGMENT;
        b[idx + 1] = x0;
        b[idx + 2] = y0;
        b[idx + 3] = x1;
        b[idx + 4] = y1;
        b[idx + 5] = Math.max(width, 0.5);
        b[idx + 6] = r;
        b[idx + 7] = g;
        b[idx + 8] = bColor;
        b[idx + 9] = a;
        this.commandCount += 1;
        return false;
    }

    /**
     * 다각형 채우기 추가.
     */
    addFill(points, color) {
        this.commitActiveSpan();
        this.stats.commandsReceived += 1;
        this._ensureCapacity(1);
        const idx = this.commandCount * 10;
        const b = this.buffer;
        const [r, g, bColor, a] = color;
        const payloadIndex = this.fillPayloads.length;
        this.fillPayloads.push(points);
        b[idx] = CMD_FILL;
        b[idx + 1] = payloadIndex;
        b[idx + 5] = 0;
        b[idx + 6] = r;
        b[idx + 7] = g;
        b[idx + 8] = bColor;
        b[idx + 9] = a;
        this.commandCount += 1;
    }

    /**
     * 원/스탬프 추가.
     */
    addStamp(x, y, radius, color) {
        this.commitActiveSpan();
        this.stats.commandsReceived += 1;
        this._ensureCapacity(1);
        const idx = this.commandCount * 10;
        const b = this.buffer;
        const [r, g, bColor, a] = color;
        b[idx] = CMD_STAMP;
        b[idx + 1] = x;
        b[idx + 2] = y;
        b[idx + 5] = radius;
        b[idx + 6] = r;
        b[idx + 7] = g;
        b[idx + 8] = bColor;
        b[idx + 9] = a;
        this.commandCount += 1;
    }

    /**
     * 모인 모든 명령을 PolygonBatcher로 일괄 전송(flush)한다.
     * 수평 Span은 삼각함수/Math.sqrt 없이 직접 `batcher.quad`로 초고속 렌더링된다.
     */
    flushToBatcher(batcher) {
        this.commitActiveSpan();
        if (this.commandCount === 0) return;

        if (typeof batcher.appendPixelCommands === 'function') {
            const emitted = batcher.appendPixelCommands(
                this.buffer, this.commandCount, this.fillPayloads,
            );
            this.stats.quadsEmitted += emitted?.quads || 0;
            this.stats.segmentsEmitted += emitted?.segments || 0;
            this.stats.flushes += 1;
            this.commandCount = 0;
            this.fillPayloads.length = 0;
            return;
        }

        const count = this.commandCount;
        const b = this.buffer;
        const color = [1, 1, 1, 1];

        for (let i = 0; i < count; i += 1) {
            const idx = i * 10;
            const type = b[idx];
            color[0] = b[idx + 6];
            color[1] = b[idx + 7];
            color[2] = b[idx + 8];
            color[3] = b[idx + 9];

            if (type === CMD_SPAN) {
                const x0 = b[idx + 1];
                const y = b[idx + 2];
                const x1 = b[idx + 3];
                const halfH = b[idx + 5] / 2;
                // 순수 선형 좌표 계산: 4꼭짓점 직사각형 quad 생성
                batcher.quad(
                    x0, y - halfH,
                    x1, y - halfH,
                    x1, y + halfH,
                    x0, y + halfH,
                    color,
                );
                this.stats.quadsEmitted += 1;
            } else if (type === CMD_SEGMENT) {
                batcher.segment(b[idx + 1], b[idx + 2], b[idx + 3], b[idx + 4], b[idx + 5], color);
                this.stats.segmentsEmitted += 1;
            } else if (type === CMD_FILL) {
                const payloadIndex = b[idx + 1] | 0;
                const points = this.fillPayloads[payloadIndex];
                if (points) batcher.convexPolygon(points, color);
            } else if (type === CMD_STAMP) {
                batcher.circle(b[idx + 1], b[idx + 2], b[idx + 5], color, 8);
            }
        }

        this.stats.flushes += 1;
        this.commandCount = 0;
        this.fillPayloads.length = 0;
    }

    /**
     * 그리지 않고 대기 중인 모든 버퍼를 초기화한다 (brush_erase_all 등).
     */
    discard() {
        this.hasActiveSpan = false;
        this.commandCount = 0;
        this.fillPayloads.length = 0;
    }

    /**
     * 압축률 통계 (0% ~ 99%).
     */
    get mergeRatio() {
        if (this.stats.commandsReceived === 0) return 0;
        return (this.stats.spansMerged / this.stats.commandsReceived) * 100;
    }
}

/**
 * 480×270 직결 텍스처 업로드용 2D 픽셀 표면 (Pixel Surface).
 * 점 찍기가 수만 번 반복되는 극단적 픽셀 작품에서 지오메트리 버텍스를 전혀 만들지 않고
 * RGBA Uint32Array 픽셀 버퍼를 gl.texSubImage2D로 직접 GPU에 올립니다.
 */
export class PixelSurface {
    constructor(width = 480, height = 270) {
        this.width = width;
        this.height = height;
        this.halfW = width / 2;
        this.halfH = height / 2;
        this.buffer = new ArrayBuffer(width * height * 4);
        this.pixels32 = new Uint32Array(this.buffer);
        this.pixels8 = new Uint8Array(this.buffer);
        this.dirty = false;
        this.dirtyMinX = width;
        this.dirtyMinY = height;
        this.dirtyMaxX = 0;
        this.dirtyMaxY = 0;
    }

    /**
     * 엔트리 무대 좌표 (-240~240, -135~135)를 픽셀 버퍼 좌표 (0~480, 0~270)로 변환
     */
    stageToPixel(x, y) {
        const px = Math.round(x + this.halfW);
        const py = Math.round(this.halfH - y);
        return { px, py };
    }

    setPixel(stageX, stageY, r, g, b, a = 255) {
        const { px, py } = this.stageToPixel(stageX, stageY);
        if (px < 0 || px >= this.width || py < 0 || py >= this.height) return;
        const idx = py * this.width + px;
        // ABGR 32비트 패킹 (리틀 엔디안)
        const val = ((a & 0xff) << 24) | ((b & 0xff) << 16) | ((g & 0xff) << 8) | (r & 0xff);
        this.pixels32[idx] = val;

        this.dirty = true;
        if (px < this.dirtyMinX) this.dirtyMinX = px;
        if (py < this.dirtyMinY) this.dirtyMinY = py;
        if (px > this.dirtyMaxX) this.dirtyMaxX = px;
        if (py > this.dirtyMaxY) this.dirtyMaxY = py;
    }

    fillSpan(stageX0, stageX1, stageY, r, g, b, a = 255) {
        const minX = Math.min(stageX0, stageX1);
        const maxX = Math.max(stageX0, stageX1);
        const { px: x0, py } = this.stageToPixel(minX, stageY);
        const { px: x1 } = this.stageToPixel(maxX, stageY);
        if (py < 0 || py >= this.height) return;
        const startX = Math.max(0, x0);
        const endX = Math.min(this.width - 1, x1);
        if (startX > endX) return;

        const val = ((a & 0xff) << 24) | ((b & 0xff) << 16) | ((g & 0xff) << 8) | (r & 0xff);
        const rowOffset = py * this.width;
        this.pixels32.fill(val, rowOffset + startX, rowOffset + endX + 1);

        this.dirty = true;
        if (startX < this.dirtyMinX) this.dirtyMinX = startX;
        if (py < this.dirtyMinY) this.dirtyMinY = py;
        if (endX > this.dirtyMaxX) this.dirtyMaxX = endX;
        if (py > this.dirtyMaxY) this.dirtyMaxY = py;
    }

    clear() {
        this.pixels32.fill(0);
        this.dirty = true;
        this.dirtyMinX = 0;
        this.dirtyMinY = 0;
        this.dirtyMaxX = this.width - 1;
        this.dirtyMaxY = this.height - 1;
    }

    /**
     * 더티 영역을 WebGL 텍스처에 업로드
     */
    uploadDirty(gl, texture) {
        if (!this.dirty || !gl || !texture) return false;
        gl.bindTexture(gl.TEXTURE_2D, texture);
        const w = this.dirtyMaxX - this.dirtyMinX + 1;
        const h = this.dirtyMaxY - this.dirtyMinY + 1;
        if (w === this.width && h === this.height) {
            gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, this.width, this.height, gl.RGBA, gl.UNSIGNED_BYTE, this.pixels8);
        } else if (w === this.width && h > 0) {
            const start = this.dirtyMinY * this.width * 4;
            gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, this.dirtyMinY, w, h, gl.RGBA, gl.UNSIGNED_BYTE,
                this.pixels8.subarray(start, start + w * h * 4));
        } else if (w > 0 && h > 0) {
            // Runtime uses WebGL1, which has no UNPACK_ROW_LENGTH/SKIP_*.
            // RGBA rows are always aligned to four bytes; pack only the dirty area.
            const bytes = w * h * 4;
            if (!this.uploadBuffer || this.uploadBuffer.length < bytes) this.uploadBuffer = new Uint8Array(bytes);
            for (let row = 0; row < h; row++) {
                const start = ((this.dirtyMinY + row) * this.width + this.dirtyMinX) * 4;
                this.uploadBuffer.set(this.pixels8.subarray(start, start + w * 4), row * w * 4);
            }
            gl.texSubImage2D(gl.TEXTURE_2D, 0, this.dirtyMinX, this.dirtyMinY, w, h, gl.RGBA, gl.UNSIGNED_BYTE,
                this.uploadBuffer.subarray(0, bytes));
        }
        this.dirty = false;
        this.dirtyMinX = this.width;
        this.dirtyMinY = this.height;
        this.dirtyMaxX = 0;
        this.dirtyMaxY = 0;
        return true;
    }
}

/** Experimental adapter AFTER the existing span merger. Never changes VM work.
 * Only opaque, byte-exact, pixel-aligned spans at depth-test off are eligible.
 * Each fallback and flush is an ordering barrier, so the target remains the
 * currently bound object's pen FBO, not a new topmost presentation layer.
 */
export class PixelSurfaceBatcher {
    constructor(batcher, { getSize, present }) {
        this.batcher = batcher;
        this.getSize = getSize;
        this.present = present;
        this.surface = null;
        this.pending = false;
        this.stats = { accepted: 0, fallback: 0, presents: 0, uploadBytes: 0 };
    }

    _span(b, o) {
        // appendPixelCommands has already proved eligibility for the whole batch.
        const s = this.surface, { width, height } = s;
        const sx = width / this.batcher.stageWidth, sy = height / this.batcher.stageHeight;
        const half = b[o + 5] / 2;
        const x0 = Math.max(0, (b[o + 1] + this.batcher.stageWidth / 2) * sx);
        const x1 = Math.min(width, (b[o + 3] + this.batcher.stageWidth / 2) * sx);
        const y0 = Math.max(0, (this.batcher.stageHeight / 2 - b[o + 2] - half) * sy);
        const y1 = Math.min(height, (this.batcher.stageHeight / 2 - b[o + 2] + half) * sy);
        if (x0 >= x1 || y0 >= y1) return true;
        const packed = (0xff000000 | Math.round(b[o + 8] * 255) << 16 |
            Math.round(b[o + 7] * 255) << 8 | Math.round(b[o + 6] * 255)) >>> 0;
        for (let y = y0; y < y1; y++) s.pixels32.fill(packed, y * width + x0, y * width + x1);
        s.dirty = true;
        s.dirtyMinX = Math.min(s.dirtyMinX, x0); s.dirtyMaxX = Math.max(s.dirtyMaxX, x1 - 1);
        s.dirtyMinY = Math.min(s.dirtyMinY, y0); s.dirtyMaxY = Math.max(s.dirtyMaxY, y1 - 1);
        this.pending = true;
        return true;
    }

    appendPixelCommands(buffer, count, payloads) {
        const { width, height } = this.getSize();
        // Mixed batches can alternate thousands of texture/vector draws. Require
        // the whole submitted chunk to qualify; fallback never changes its order.
        for (let i = 0; i < count; i++) {
            if (!this._canSpan(buffer, i * 10, width, height)) {
                this.flush();
                this.stats.fallback += count;
                return this.batcher.appendPixelCommands(buffer, count, payloads);
            }
        }
        this.batcher.flush();
        if (!this.surface || this.surface.width !== width || this.surface.height !== height) {
            this.flush();
            this.surface = new PixelSurface(width, height);
        }
        for (let i = 0; i < count; i++) this._span(buffer, i * 10);
        this.stats.accepted += count;
        return { quads: 0, segments: 0 };
    }

    _canSpan(b, o, width, height) {
        if (b[o] !== CMD_SPAN || b[o + 9] !== 1 || this.batcher.depthTest) return false;
        const sx = width / this.batcher.stageWidth, sy = height / this.batcher.stageHeight, half = b[o + 5] / 2;
        return Number.isInteger(width) && width > 0 && Number.isInteger(height) && height > 0 &&
            Number.isInteger((b[o + 1] + this.batcher.stageWidth / 2) * sx) &&
            Number.isInteger((b[o + 3] + this.batcher.stageWidth / 2) * sx) &&
            Number.isInteger((this.batcher.stageHeight / 2 - b[o + 2] - half) * sy) &&
            Number.isInteger((this.batcher.stageHeight / 2 - b[o + 2] + half) * sy) &&
            this._byteColor(b[o+6]) && this._byteColor(b[o+7]) && this._byteColor(b[o+8]);
    }

    _byteColor(c) { return c >= 0 && c <= 1 && Math.fround(Math.round(c * 255) / 255) === c; }

    flush() {
        if (!this.pending) return;
        const s = this.surface;
        const x0 = s.dirtyMinX, x1 = s.dirtyMaxX, y0 = s.dirtyMinY, y1 = s.dirtyMaxY;
        this.stats.uploadBytes += (x1 - x0 + 1) * (y1 - y0 + 1) * 4;
        this.present(s);
        this.stats.presents++;
        // Clear the transient overlay on CPU, carrying this dirty region into
        // the next upload. Old opaque pixels must not cover intervening vectors.
        for (let y = y0; y <= y1; y++) s.pixels32.fill(0, y * s.width + x0, y * s.width + x1 + 1);
        s.dirty = true; s.dirtyMinX = x0; s.dirtyMaxX = x1; s.dirtyMinY = y0; s.dirtyMaxY = y1;
        this.pending = false;
    }
}

/**
 * PixelFastPath를 VM의 sink로 연결하는 어댑터 생성기.
 * PolygonBatcher 앞단에서 연속된 스캔라인 픽셀들을 병합하여
 * 드로우콜과 버텍스를 최대 99% 절약합니다.
 */
export function createPixelFastPathSink(batcher, colorFromCss, options = {}) {
    const cmdBuffer = new PixelCommandBuffer(options);

    return {
        consumesFillPathSynchronously: true,
        cmdBuffer,

        line(x0, y0, x1, y1, width, color, alpha) {
            const parsed = colorFromCss(color, alpha);
            cmdBuffer.addLine(x0, y0, x1, y1, width, parsed);
        },

        fill(points, color, alpha) {
            const parsed = colorFromCss(color, alpha);
            cmdBuffer.addFill(points, parsed);
        },

        stamp(x, y, thickness, color, alpha) {
            const parsed = colorFromCss(color, alpha);
            cmdBuffer.addStamp(x, y, Math.max(thickness, 1) / 2, parsed);
        },

        flush() {
            cmdBuffer.flushToBatcher(options.pixelSurfaceBatcher || batcher);
            options.pixelSurfaceBatcher?.flush();
        },

        clear() {
            cmdBuffer.discard();
        },

        text() {},
        sound() {},
        depth(z) {
            this.flush();
            batcher.setDepth(z);
        },
        depthTest(on) {
            this.flush();
            batcher.setDepthTest(on);
        },
    };
}

export default PixelCommandBuffer;
