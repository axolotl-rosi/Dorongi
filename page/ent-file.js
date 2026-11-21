/**
 * 검증 fixture용 로컬 `.ent` → project.json 보조 함수.
 *
 * 저장소의 대시보드는 `.ent`를 서버(`/api/load`)로 올려서 풀지만, 확장에는 서버가
 * 없다. gzip은 브라우저가 `DecompressionStream`으로 풀어 주고, tar는 헤더가 512바이트
 * 고정이라 직접 읽는 편이 어떤 라이브러리를 들고 오는 것보다 짧다.
 *
 * 꺼내는 것은 `temp/project.json`과, **그 작품이 실제로 쓰는 모양·소리**다.
 * 엔트리 서버 작품은 에셋을 주소(`/uploads/…`)로만 들고 있어서 꺼낼 것이 없지만,
 * 로컬에서 만든 `.ent`는 그림이 꾸러미 안(`temp/aa/bb/image/…`)에만 있다. 대시보드는
 * 이걸 `/api/ent-asset/`으로 내주는데 확장에는 서버가 없으므로, 여기서 `blob:`
 * 주소로 바꿔 끼운다 — 안 바꾸면 등장인물이 전부 안 보이는 무대가 된다.
 *
 * 쓰지 않는 파일은 그대로 둔다. project.json이 가리키는 자리만 꺼내므로, 꾸러미에
 * 남아 있는 옛 모양 수 MB를 메모리로 끌어오지 않는다.
 *
 * `lib/tar-portable.js`의 `forEachTarEntry`와 같은 규칙으로 읽는다. 다른 규칙으로
 * 읽으면 "서버로 올리면 열리는데 끌어다 놓으면 안 열리는" 작품이 생긴다.
 */

const BLOCK = 512;
const NAME_LEN = 100;
const SIZE_OFF = 124;
const SIZE_LEN = 12;
const TARGET = 'temp/project.json';

/** 50MB — 서버의 업로드 상한과 같게 둔다. */
const MAX_BYTES = 50 * 1024 * 1024;

/**
 * 압축을 **푼 뒤** 허용하는 크기. 파일 크기 상한만으로는 못 막는다 — gzip은
 * 0으로 채운 파일을 1000배 이상으로 압축하므로, 50MB를 통과한 파일 하나가
 * 수십 GB로 부풀어 탭을 메모리로 죽일 수 있다. 사용자 눈에는 "확장이 켜져
 * 있으면 엔트리가 멈춘다"로 보인다.
 */
const MAX_UNPACKED = 256 * 1024 * 1024;

const ascii = (bytes, from, len) => {
    let out = '';
    for (let i = from; i < from + len; i += 1) {
        const c = bytes[i];
        if (c === 0) break;
        out += String.fromCharCode(c);
    }
    return out;
};

/**
 * tar에서 파일 하나를 꺼낸다. 엔트리가 만드는 tar는 `./temp/...`처럼 점을 붙이기도
 * 해서 두 이름을 다 본다.
 * @returns {Uint8Array|null}
 */
export function extractFromTar(bytes, target = TARGET) {
    let found = null;
    forEachEntry(bytes, (name, data) => {
        if (name === target || name === `./${target}`) {
            found = data;
            return false;
        }
        return true;
    });
    return found;
}

/**
 * tar를 한 번 훑으면서 항목마다 `visit(name, data)`를 부른다. `visit`이 false를
 * 돌려주면 멈춘다.
 *
 * 이름은 `./`를 떼어 정규화해서 넘긴다 — 엔트리가 만드는 tar는 같은 파일을
 * `temp/…`로도, `./temp/…`로도 적어서, 안 떼면 project.json의 주소와 안 맞는다.
 */
function forEachEntry(bytes, visit) {
    let offset = 0;
    while (offset + BLOCK <= bytes.length) {
        // 헤더가 0으로 시작하면 끝 블록이다.
        if (bytes[offset] === 0) break;
        const raw = ascii(bytes, offset, NAME_LEN).replace(/\0.*/, '');
        const sizeText = ascii(bytes, offset + SIZE_OFF, SIZE_LEN).trim();
        const size = parseInt(sizeText, 8) || 0;
        const dataStart = offset + BLOCK;
        const name = raw.replace(/^\.\//, '');
        if (name && !name.endsWith('/')) {
            if (visit(name, bytes.subarray(dataStart, dataStart + size)) === false) return;
        }
        offset = dataStart + Math.ceil(size / BLOCK) * BLOCK;
    }
}

/** 꾸러미 안의 자리를 가리키는 주소인가(`temp/…`). 주소다 싶으면 건드리지 않는다. */
function packedPath(url) {
    if (typeof url !== 'string' || !url) return null;
    const clean = url.replace(/^\.\//, '');
    return /^temp\//.test(clean) ? clean : null;
}

/** 확장자로 보는 MIME. 틀리면 크롬이 그림을 디코드하지 못한다(특히 svg). */
const MIME = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    svg: 'image/svg+xml',
    webp: 'image/webp',
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    ogg: 'audio/ogg',
};

function mimeOf(path) {
    const ext = (path.split('.').pop() || '').toLowerCase();
    return MIME[ext] || 'application/octet-stream';
}

/**
 * 꾸러미 안에만 있는 모양·소리를 `blob:` 주소로 바꿔 끼운다.
 *
 * project.json이 **가리키는 자리만** 꺼낸다. 꾸러미에 남아 있는 안 쓰는 파일까지
 * 전부 Blob으로 만들면 작품 하나 열 때마다 메모리가 꾸러미 크기만큼 늘어난다.
 *
 * 돌려주는 주소 목록은 호출자가 작품을 닫을 때 `revokeObjectURL`로 되돌려 준다
 * — 안 되돌리면 작품을 여러 번 끌어다 놓는 동안 탭에 Blob이 쌓인다.
 *
 * @returns {{urls: string[], attached: number, missing: number}}
 */
export function attachPackedAssets(project, tar) {
    const wanted = new Map(); // 꾸러미 경로 → 그 경로를 쓰는 에셋들
    const want = (asset) => {
        const path = packedPath(asset?.fileurl);
        if (!path) return;
        if (!wanted.has(path)) wanted.set(path, []);
        wanted.get(path).push(asset);
    };
    for (const object of project?.objects || []) {
        for (const picture of object?.sprite?.pictures || []) want(picture);
        for (const sound of object?.sprite?.sounds || []) want(sound);
    }

    const urls = [];
    let attached = 0;
    if (wanted.size && typeof URL?.createObjectURL === 'function') {
        forEachEntry(tar, (name, data) => {
            const assets = wanted.get(name);
            if (!assets) return true;
            // `subarray`는 tar 전체 버퍼를 붙들고 있다. Blob에 복사해 넣어야
            // 꾸러미 원본을 놓아 줄 수 있다.
            const url = URL.createObjectURL(new Blob([data.slice()], { type: mimeOf(name) }));
            urls.push(url);
            for (const asset of assets) {
                asset.fileurl = url;
                attached += 1;
            }
            wanted.delete(name);
            return true;
        });
    }
    // 남은 것은 project.json이 가리키는데 꾸러미에 없는 파일이다. 숫자로만 남긴다
    // — 관문이 `pictureMissing`으로 같은 사실을 다시 보고, 거기서 물러난다.
    let missing = 0;
    for (const assets of wanted.values()) missing += assets.length;
    return { urls, attached, missing };
}

/** gzip 매직(1f 8b). `.ent`는 gzip인데, 아닌 파일을 받으면 여기서 말해 준다. */
function isGzip(bytes) {
    return bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

async function gunzip(bytes) {
    if (typeof DecompressionStream !== 'function') {
        throw new Error('이 브라우저는 gzip 해제를 지원하지 않습니다');
    }
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    // 조각마다 센다. Response로 통째로 받으면 상한을 넘었다는 걸 **이미 다 받은
    // 뒤에야** 알게 되고, 그때는 메모리가 이미 나갔다.
    const reader = stream.getReader();
    const chunks = [];
    let total = 0;
    try {
        for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            total += value.length;
            if (total > MAX_UNPACKED) {
                await reader.cancel();
                throw new Error(`압축을 풀었을 때 너무 큽니다 (상한 ${MAX_UNPACKED / 1024 / 1024}MB)`);
            }
            chunks.push(value);
        }
    } finally {
        reader.releaseLock();
    }
    const out = new Uint8Array(total);
    let at = 0;
    for (const chunk of chunks) { out.set(chunk, at); at += chunk.length; }
    return out;
}

/**
 * @param {File|Blob} file
 * @returns {Promise<{project: object, assets: {urls: string[], attached: number,
 *   missing: number}}>} 파싱된 project.json(정규화는 호출자가 한다)과, 꾸러미에서
 *   꺼내 끼운 `blob:` 주소들. 주소는 작품을 닫을 때 호출자가 되돌려 준다.
 */
export async function readEntFile(file) {
    if (file.size > MAX_BYTES) {
        throw new Error(`파일이 너무 큽니다 (${Math.round(file.size / 1024 / 1024)}MB, 상한 50MB)`);
    }
    const raw = new Uint8Array(await file.arrayBuffer());
    if (!isGzip(raw)) throw new Error('gzip으로 묶인 .ent가 아닙니다');

    const tar = await gunzip(raw);
    const json = extractFromTar(tar);
    if (!json) throw new Error('.ent 안에 temp/project.json이 없습니다');

    let project;
    try {
        project = JSON.parse(new TextDecoder().decode(json));
    } catch (e) {
        throw new Error(`project.json을 읽지 못했습니다 — ${e.message}`);
    }
    return { project, assets: attachPackedAssets(project, tar) };
}

export default readEntFile;
