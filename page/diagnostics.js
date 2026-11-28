// Local, bounded metadata only. Never creates a context or runs a VM tick.
export function runtimeDiagnostics(runtime, environment = globalThis, cachedGraphics = null) {
    const gl = runtime?.gl;
    const read = key => {
        try {
            const value = key == null ? null : gl?.getParameter(key);
            return typeof value === 'string' ? value.slice(0, 256)
                : typeof value === 'number' && Number.isFinite(value) ? value : null;
        } catch { return null; }
    };
    let debug;
    if (!cachedGraphics) {
        try { debug = gl?.getExtension('WEBGL_debug_renderer_info'); } catch {}
    }
    return {
        browser: String(environment.navigator?.userAgent || '').slice(0, 240),
        devicePixelRatio: environment.devicePixelRatio || 1,
        crossOriginIsolated: environment.crossOriginIsolated === true,
        graphics: cachedGraphics || {
            renderer: read(debug?.UNMASKED_RENDERER_WEBGL ?? gl?.RENDERER),
            vendor: read(debug?.UNMASKED_VENDOR_WEBGL ?? gl?.VENDOR),
            version: read(gl?.VERSION),
            maxTextureSize: read(gl?.MAX_TEXTURE_SIZE),
        },
        canvas: { width: runtime?.canvas?.width || 0, height: runtime?.canvas?.height || 0 },
        engine: {
            computeLevel: runtime?.computeLevel,
            turbo: runtime?.turbo,
            nativeTier: runtime?.nativeTier,
            worker: runtime?.workerVmEnabled,
            dororong: runtime?.dororongMode,
            axolotl: runtime?.axolotlMode,
            preserveLoopYield: runtime?.preserveLoopYield,
            renderQuality: runtime?.renderQualityMode,
            renderScale: runtime?.renderScale,
            dut: runtime?.dutCompatibility,
            tess: runtime?.tessCompatibilityMode,
        },
    };
}
