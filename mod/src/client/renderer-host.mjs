import { computeVideoTargetTime, shouldSeekVideo } from './video-sync.mjs';
import { createShaderLayer } from './shader-renderer.mjs';
import { createAtmosphereLayer } from './atmosphere-layer.mjs';

const GRAIN_SVG = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='120' height='120'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='120' height='120' filter='url(%23n)' opacity='0.5'/%3E%3C/svg%3E")`;

const applyTransitionEnter = (el, transition) => {
    if (transition === 'none') {
        el.style.transition = 'none';
        el.style.opacity = '1';
        el.style.transform = '';
        el.style.filter = '';
        return;
    }
    el.style.opacity = '0';
    if (transition === 'zoom-fade') {
        el.style.transform = 'scale(1.07)';
        el.style.transition = 'opacity 360ms ease, transform 420ms ease';
    } else if (transition === 'blur-fade') {
        el.style.filter = 'blur(14px)';
        el.style.transition = 'opacity 340ms ease, filter 380ms ease';
    } else if (transition === 'slide-up') {
        el.style.transform = 'translate3d(0, 3.5%, 0)';
        el.style.transition = 'opacity 320ms ease, transform 360ms ease';
    } else {
        el.style.transition = 'opacity 260ms ease';
    }
    requestAnimationFrame(() => {
        el.style.opacity = '1';
        el.style.transform = '';
        el.style.filter = '';
    });
};

/**
 * RendererHost v0.2:
 * - Double-buffered crossfade mounting with generation-token cancellation (T-05)
 * - Static preview protection (0 WebGL/video engines, T-07)
 * - WE Scene / WE Web isolated iframes with fallback & WE user properties push
 * - Lyric readability gradient band overlay, Ken Burns slow motion, chorus boost
 * - Audio-video drift-threshold sync (T-08)
 */
export const createRendererHost = ({ container, rpc, staticMode = false, onStatus = () => {} }) => {
    const root = document.createElement('div');
    root.style.cssText = 'position:absolute;inset:0;overflow:hidden;background:#0a0c12;pointer-events:none;';

    const stage = document.createElement('div');
    stage.style.cssText = 'position:absolute;inset:0;transform-origin:center center;will-change:transform,filter;';

    const dimOverlay = document.createElement('div');
    dimOverlay.style.cssText = 'position:absolute;inset:0;pointer-events:none;transition:background 180ms ease;';

    const lyricBandOverlay = document.createElement('div');
    lyricBandOverlay.style.cssText = 'position:absolute;inset:0;pointer-events:none;transition:background 240ms ease;';

    const vignetteOverlay = document.createElement('div');
    vignetteOverlay.style.cssText = 'position:absolute;inset:0;pointer-events:none;';

    const tempOverlay = document.createElement('div');
    tempOverlay.style.cssText = 'position:absolute;inset:0;pointer-events:none;mix-blend-mode:soft-light;transition:background 180ms ease;';

    const grainOverlay = document.createElement('div');
    grainOverlay.style.cssText = `position:absolute;inset:0;pointer-events:none;background-image:${GRAIN_SVG};background-repeat:repeat;opacity:0;mix-blend-mode:overlay;`;

    root.appendChild(stage);
    root.appendChild(dimOverlay);
    root.appendChild(tempOverlay);
    root.appendChild(grainOverlay);
    root.appendChild(lyricBandOverlay);
    root.appendChild(vignetteOverlay);
    const atmosphereLayer = createAtmosphereLayer(root, { staticMode });
    container.appendChild(root);

    let generation = 0;
    let activeSession = null;
    let activeAbort = null;
    let pausedNow = false;
    const fadingOut = new Map();
    let currentMedia = null;
    let audioWasActive = false;
    let pulseLevel = 0;
    let prevEnergy = 0;
    let chorusBlend = 0;
    let kenBurnsPhase = 0;
    let pointerTargetX = 0;
    let pointerTargetY = 0;
    let pointerX = 0;
    let pointerY = 0;
    let currentSettings = {};
    let currentOverride = null;
    let currentKind = null;
    let autoDimExtra = 0;
    let nightDimExtra = 0;
    let atmosphereOverride = null;
    let lastStatus = { state: 'idle', wallpaperId: null, error: null };

    const reportStatus = (next) => {
        lastStatus = { ...next, timestamp: Date.now() };
        onStatus(lastStatus);
    };

    const lyricBandBackground = (dimPct, pos) => {
        if (dimPct <= 0) return 'none';
        const alpha = (Math.min(85, dimPct) / 100).toFixed(3);
        if (pos === 'top') {
            return `linear-gradient(to bottom, rgba(0,0,0,${alpha}) 0%, rgba(0,0,0,${(alpha * 0.5).toFixed(3)}) 32%, rgba(0,0,0,0) 62%)`;
        }
        if (pos === 'bottom') {
            return `linear-gradient(to top, rgba(0,0,0,${alpha}) 0%, rgba(0,0,0,${(alpha * 0.5).toFixed(3)}) 32%, rgba(0,0,0,0) 62%)`;
        }
        return `linear-gradient(to bottom, rgba(0,0,0,0) 15%, rgba(0,0,0,${alpha}) 42%, rgba(0,0,0,${alpha}) 58%, rgba(0,0,0,0) 85%)`;
    };

    const applyFilters = (settings = currentSettings, override = currentOverride, { scaleExtra = 0, tx = 0, ty = 0 } = {}) => {
        currentSettings = settings || {};
        currentOverride = override || null;
        const blurPx = Math.max(0, Number(currentSettings.blurPx) || 0);
        const baseSat = Math.max(0, Number(currentSettings.saturation ?? 100));
        const sat = baseSat + chorusBlend * 14;
        const contrast = Math.max(50, Math.min(180, Number(currentSettings.contrast ?? 100)));
        const temperature = Math.max(-100, Math.min(100, Number(currentSettings.temperature ?? 0)));
        const filmGrain = Math.max(0, Math.min(100, Number(currentSettings.filmGrain ?? 0)));
        const baseDim = Math.max(0, Math.min(90, Number(currentSettings.dim ?? 25)));
        const dimOffset = Number(currentOverride?.dimOffset) || 0;
        const effectiveDim = Math.max(0, Math.min(92, baseDim + dimOffset + autoDimExtra + nightDimExtra));
        const vignette = Math.max(0, Math.min(100, Number(currentSettings.vignette ?? 30)));
        const lyricBandDim = Math.max(0, Math.min(80, Number(currentSettings.lyricBandDim ?? 0)));
        const lyricBandPos = currentSettings.lyricBandPos || 'center';

        stage.style.filter = `blur(${blurPx}px) saturate(${sat.toFixed(1)}%) contrast(${contrast.toFixed(0)}%)`;
        const blurOverscan = blurPx > 0 ? Math.min(0.12, blurPx * 0.004) : 0;
        const parallaxStrength = Math.max(0, Math.min(100, Number(currentSettings.parallaxStrength ?? 0)));
        const parallaxOverscan = parallaxStrength > 0 ? (parallaxStrength / 100) * 0.065 : 0;
        const overscan = 1 + blurOverscan + parallaxOverscan;
        const scale = overscan + scaleExtra;
        if (scale > 1.0001 || Math.abs(tx) > 0.01 || Math.abs(ty) > 0.01) {
            stage.style.transform = `translate3d(${tx.toFixed(2)}%, ${ty.toFixed(2)}%, 0) scale(${scale.toFixed(4)})`;
        } else {
            stage.style.transform = '';
        }
        dimOverlay.style.background = `rgba(0, 0, 0, ${(effectiveDim / 100).toFixed(3)})`;
        tempOverlay.style.background = temperature > 0
            ? `rgba(255, 165, 70, ${(temperature / 100 * 0.32).toFixed(3)})`
            : temperature < 0
                ? `rgba(80, 155, 255, ${(Math.abs(temperature) / 100 * 0.32).toFixed(3)})`
                : 'none';
        grainOverlay.style.opacity = filmGrain > 0 ? (filmGrain / 100 * 0.42).toFixed(3) : '0';
        lyricBandOverlay.style.background = lyricBandBackground(lyricBandDim, lyricBandPos);
        vignetteOverlay.style.background = vignette > 0
            ? `radial-gradient(ellipse at center, rgba(0,0,0,0) 45%, rgba(0,0,0,${(vignette / 100 * 0.85).toFixed(3)}) 100%)`
            : 'none';
        atmosphereLayer.setMode(atmosphereOverride || currentSettings.atmosphere || 'none');
    };

    const createImageLayer = (url, { fit = 'cover', focusX = 50, focusY = 50 } = {}) => {
        const wrap = document.createElement('div');
        wrap.style.cssText = 'position:absolute;inset:0;opacity:0;transition:opacity 240ms ease;';

        if (fit === 'blur-fill') {
            const bg = document.createElement('img');
            bg.src = url;
            bg.decoding = 'async';
            bg.style.cssText = 'position:absolute;inset:-5%;width:110%;height:110%;object-fit:cover;filter:blur(28px) brightness(0.6);';
            wrap.appendChild(bg);
        }

        const img = document.createElement('img');
        img.src = url;
        img.decoding = 'async';
        const objectFit = fit === 'cover' ? 'cover' : 'contain';
        img.style.cssText = `position:absolute;inset:0;width:100%;height:100%;object-fit:${objectFit};object-position:${focusX}% ${focusY}%;`;
        wrap.appendChild(img);

        return {
            el: wrap,
            ready: new Promise((resolve, reject) => {
                if (img.complete && img.naturalWidth > 0) { resolve(); return; }
                img.onload = () => resolve();
                img.onerror = () => reject(new Error('Image decode failed'));
            }),
            video: null,
            dispose() {
                img.onload = null;
                img.onerror = null;
                wrap.remove();
            },
        };
    };

    const createVideoLayer = (url, { fit = 'cover', focusX = 50, focusY = 50, speed = 1 } = {}) => {
        const wrap = document.createElement('div');
        wrap.style.cssText = 'position:absolute;inset:0;opacity:0;transition:opacity 240ms ease;';

        const backdrop = fit === 'blur-fill' ? document.createElement('canvas') : null;
        const backdropContext = backdrop?.getContext('2d', { alpha: false });
        if (backdrop) {
            backdrop.style.cssText = 'position:absolute;inset:-5%;width:110%;height:110%;object-fit:cover;filter:blur(28px) brightness(0.6);';
            wrap.appendChild(backdrop);
        }
        const video = document.createElement('video');
        video.src = url;
        video.muted = true;
        video.defaultMuted = true;
        video.volume = 0;
        video.loop = true;
        video.playsInline = true;
        video.preload = 'auto';
        video.playbackRate = Math.max(0.25, Math.min(2, Number(speed) || 1));
        const objectFit = fit === 'cover' ? 'cover' : 'contain';
        video.style.cssText = `position:absolute;inset:0;width:100%;height:100%;object-fit:${objectFit};object-position:${focusX}% ${focusY}%;`;
        wrap.appendChild(video);

        let backdropTime = -1;
        const drawBackdrop = () => {
            if (!backdropContext || video.readyState < 2 || video.currentTime === backdropTime) return;
            const width = video.videoWidth;
            const height = video.videoHeight;
            if (!width || !height) return;
            const scale = Math.min(1, 320 / Math.max(width, height));
            const w = Math.max(1, Math.round(width * scale));
            const h = Math.max(1, Math.round(height * scale));
            if (backdrop.width !== w || backdrop.height !== h) {
                backdrop.width = w;
                backdrop.height = h;
            }
            try {
                backdropContext.drawImage(video, 0, 0, w, h);
                backdropTime = video.currentTime;
            } catch {
                // The foreground can still play if the current video frame cannot be drawn.
            }
        };
        if (backdropContext) video.addEventListener('seeked', drawBackdrop);

        let cleanupLoading;
        const ready = new Promise((resolve, reject) => {
            const onCanPlay = () => {
                cleanupLoading();
                drawBackdrop();
                resolve();
            };
            const onErr = () => {
                cleanupLoading();
                reject(new Error('Video decode failed'));
            };
            cleanupLoading = () => {
                video.removeEventListener('loadeddata', onCanPlay);
                video.removeEventListener('canplay', onCanPlay);
                video.removeEventListener('error', onErr);
            };
            video.addEventListener('loadeddata', onCanPlay, { once: true });
            video.addEventListener('canplay', onCanPlay, { once: true });
            video.addEventListener('error', onErr, { once: true });
        });

        return {
            el: wrap,
            ready,
            video,
            step: backdropContext ? drawBackdrop : undefined,
            pause() { try { video.pause(); } catch {} },
            resume() { try { Promise.resolve(video.play()).catch(() => {}); } catch {} },
            dispose() {
                cleanupLoading();
                if (backdropContext) video.removeEventListener('seeked', drawBackdrop);
                try {
                    video.pause();
                    video.removeAttribute('src');
                    video.load();
                } catch {}
                wrap.remove();
            },
        };
    };

    const createWeLayer = async (wallpaper, { fit, weProps, signal }) => {
        const scene = wallpaper.kind === 'we-scene';
        const openMethod = scene ? 'frame.scene' : 'frame.web';
        const releaseMethod = scene ? 'frame.releaseScene' : 'frame.releaseWeb';
        const res = await rpc.call(openMethod, { id: wallpaper.id });
        if (!res?.ok) throw new Error(res?.error || 'Wallpaper frame unavailable');

        const releaseFrame = () => {
            void rpc.call(releaseMethod, { frameId: res.frameId }).catch(() => {});
        };
        if (signal.aborted) {
            releaseFrame();
            throw signal.reason;
        }

        const wrap = document.createElement('div');
        wrap.style.cssText = 'position:absolute;inset:0;opacity:0;transition:opacity 240ms ease;';

        const iframe = document.createElement('iframe');
        iframe.setAttribute('sandbox', 'allow-scripts allow-same-origin');
        iframe.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;border:0;';
        wrap.appendChild(iframe);

        const post = (kind, payload = {}) => {
            const message = scene ? { __foliaSceneIn: 1, type: kind, ...payload } : { __foliaWe: 1, kind, ...payload };
            iframe.contentWindow?.postMessage(message, res.origin);
        };
        const setProperties = (properties) => {
            const values = { ...res.defaultProperties, ...properties };
            if (Object.keys(values).length) post('properties', { values });
        };

        let resolveReady;
        let rejectReady;
        const ready = new Promise((resolve, reject) => {
            resolveReady = resolve;
            rejectReady = reject;
        });
        const timer = setTimeout(() => rejectReady(new Error(scene ? 'Scene load timeout' : 'Web load timeout')), 10_000);
        const finishListening = () => {
            clearTimeout(timer);
            window.removeEventListener('message', onMessage);
        };
        const onMessage = (event) => {
            if (event.source !== iframe.contentWindow || event.origin !== res.origin) return;
            const msg = event.data;
            if (scene && msg?.__foliaScene === 1 && msg.type === 'error') {
                finishListening();
                rejectReady(new Error(msg.message || 'Scene runtime error'));
            } else if (scene ? msg?.__foliaScene === 1 && msg.type === 'ready' : msg?.__foliaWeReady === 1) {
                finishListening();
                setProperties(weProps);
                resolveReady();
            }
        };
        window.addEventListener('message', onMessage);

        const url = new URL(scene ? res.hostUrl : res.url);
        if (scene) url.searchParams.set('fit', fit === 'cover' ? 'cover' : 'contain');
        iframe.src = url.href;

        let disposed = false;
        return {
            el: wrap,
            ready,
            video: null,
            pause() { if (scene) post('pause'); },
            resume() { if (scene) post('resume'); },
            setAudio(bands) {
                const values = Array.from(bands);
                if (scene) post('audio', { left: values, right: values });
                else post('audio', { values: values.concat(values) });
            },
            setMedia(media) { post('media', { media }); },
            setProperties,
            dispose() {
                if (disposed) return;
                disposed = true;
                finishListening();
                wrap.remove();
                releaseFrame();
            },
        };
    };

    const waitForLayer = (layer, signal, timeout) => {
        stage.appendChild(layer.el);
        return new Promise((resolve, reject) => {
            const finish = (callback) => (value) => {
                clearTimeout(timer);
                signal.removeEventListener('abort', onAbort);
                callback(value);
            };
            const fail = finish(reject);
            const onAbort = () => fail(signal.reason);
            const timer = setTimeout(() => fail(new Error('Wallpaper load timeout')), timeout);
            signal.addEventListener('abort', onAbort, { once: true });
            if (signal.aborted) onAbort();
            layer.ready.then(finish(resolve), fail);
        });
    };

    const mountWallpaper = async (wallpaper, { settings = {}, override = null, weProps = null, paused = false } = {}) => {
        generation += 1;
        const myGen = generation;
        if (activeAbort) activeAbort.abort();
        const abort = new AbortController();
        activeAbort = abort;
        pausedNow = paused;

        currentKind = wallpaper?.kind || null;
        kenBurnsPhase = 0;
        applyFilters(settings, override);

        if (!wallpaper) {
            if (activeSession) {
                activeSession.dispose();
                activeSession = null;
            }
            reportStatus({ state: 'empty', wallpaperId: null, error: null });
            return { mounted: false, video: null };
        }

        const fit = override?.fit || settings.fit || 'cover';
        const focusX = override?.focusX ?? 50;
        const focusY = override?.focusY ?? 50;
        const speed = override?.speed ?? Number(settings.videoSpeed ?? 1);
        const previewOnly = staticMode || (container.clientWidth > 0 && container.clientWidth < 180);

        let candidate = null;
        let fallbackUsed = false;
        let fallbackError = null;
        const poster = wallpaper.previewUrl || wallpaper.artUrl;
        const timeout = wallpaper.origin === 'remote' ? 15_000 : 10_000;
        try {
            try {
                if (previewOnly) {
                    if (!poster) throw new Error('No preview image');
                    candidate = createImageLayer(poster, { fit, focusX, focusY });
                } else if (wallpaper.kind === 'shader') {
                    candidate = createShaderLayer({
                        fragmentSource: wallpaper.fragmentSource,
                        staticMode: previewOnly,
                        paused,
                    });
                } else if (wallpaper.kind === 'video' || wallpaper.kind === 'we-video') {
                    candidate = createVideoLayer(wallpaper.fileUrl, { fit, focusX, focusY, speed });
                } else if (wallpaper.kind === 'we-scene' || wallpaper.kind === 'we-web') {
                    candidate = await createWeLayer(wallpaper, { fit, weProps, signal: abort.signal });
                } else {
                    const imgUrl = wallpaper.fileUrl || poster;
                    if (!imgUrl) throw new Error('Missing image URL');
                    candidate = createImageLayer(imgUrl, { fit, focusX, focusY });
                }
                await waitForLayer(candidate, abort.signal, timeout);
            } catch (error) {
                if (abort.signal.aborted || previewOnly || !poster || wallpaper.fileUrl === poster) throw error;
                candidate?.dispose();
                fallbackUsed = true;
                fallbackError = String(error?.message || error);
                candidate = createImageLayer(poster, { fit, focusX, focusY });
                await waitForLayer(candidate, abort.signal, timeout);
            }

            if (myGen !== generation || abort.signal.aborted) {
                candidate.dispose();
                return { mounted: false, video: null };
            }

            applyTransitionEnter(candidate.el, settings.transition || 'fade');
            const previous = activeSession;
            activeSession = candidate;
            if (pausedNow) candidate.pause?.();
            else candidate.resume?.();
            if (currentMedia) candidate.setMedia?.(currentMedia);
            if (previous) {
                const delay = settings.transition === 'none' ? 0 : 420;
                const timer = setTimeout(() => {
                    fadingOut.delete(previous);
                    previous.dispose();
                }, delay);
                fadingOut.set(previous, timer);
            }
            reportStatus({ state: fallbackUsed ? 'fallback' : previewOnly ? 'preview' : 'active', wallpaperId: wallpaper.id, error: fallbackError });
            return { mounted: true, video: candidate.video || null };
        } catch (error) {
            if (candidate) candidate.dispose();
            if (myGen === generation && !abort.signal.aborted) {
                reportStatus({ state: 'error', wallpaperId: wallpaper.id, error: String(error?.message || error) });
            }
            return { mounted: false, video: null };
        }
    };

    const setPaused = (isPaused) => {
        pausedNow = isPaused;
        if (isPaused) activeSession?.pause?.();
        else activeSession?.resume?.();
    };

    const syncVideoPosition = ({ songPosition, offsetSec = 0, force = false } = {}) => {
        const video = activeSession?.video;
        if (!video || !Number.isFinite(video.duration) || video.duration <= 0) return false;
        const target = computeVideoTargetTime({
            songPosition,
            offsetSec,
            videoDuration: video.duration,
            loop: video.loop !== false,
        });
        if (shouldSeekVideo({ currentTime: video.currentTime, targetTime: target, videoDuration: video.duration, force })) {
            try {
                video.currentTime = target;
                return true;
            } catch {
                return false;
            }
        }
        return false;
    };

    const pushFrame = ({ bands = null, paused = false, isChorus = false, dtSec = 1 / 60 } = {}) => {
        if (staticMode) return;
        const chorusEnabled = currentSettings.chorusBoost !== false;
        const targetChorus = (!paused && chorusEnabled && isChorus) ? 1 : 0;
        chorusBlend += (targetChorus - chorusBlend) * Math.min(1, dtSec * 3.5);

        const pulseStrength = Number(currentSettings.pulseStrength ?? 20);
        const effectivePulseStrength = pulseStrength * (1 + chorusBlend * 0.65);

        if (bands?.length) {
            const hasAudio = bands.some((value) => value > 0);
            if (!paused || audioWasActive || hasAudio) activeSession?.setAudio?.(bands);
            audioWasActive = hasAudio;
        }
        if (paused || !bands || !bands.length) {
            pulseLevel *= 0.82;
            if (pulseLevel < 0.002) pulseLevel = 0;
        } else {
            if (effectivePulseStrength > 0) {
                let sum = 0;
                const len = Math.min(bands.length, 16);
                for (let i = 0; i < len; i += 1) sum += bands[i] || 0;
                const energy = Math.pow(sum / Math.max(1, len), 0.55);
                const rise = Math.max(0, energy - prevEnergy);
                prevEnergy = energy;
                const target = Math.min(1, rise * 2.4);
                pulseLevel += (target - pulseLevel) * (target > pulseLevel ? 0.42 : 0.14);
            }
        }

        let kbScale = 0;
        let tx = 0;
        let ty = 0;
        if (currentSettings.kenBurns === true && currentKind === 'image') {
            if (!paused) kenBurnsPhase += Math.min(0.05, Math.max(0, dtSec)) * 0.18;
            kbScale = 0.04 + 0.035 * Math.sin(kenBurnsPhase);
            tx = 1.4 * Math.sin(kenBurnsPhase * 0.7);
            ty = 1.0 * Math.cos(kenBurnsPhase * 0.5);
        }

        const parallaxStrength = Math.max(0, Math.min(100, Number(currentSettings.parallaxStrength ?? 0)));
        if (parallaxStrength > 0 && !paused) {
            const smooth = Math.min(1, dtSec * 6.5);
            pointerX += (pointerTargetX - pointerX) * smooth;
            pointerY += (pointerTargetY - pointerY) * smooth;
            const maxShift = (parallaxStrength / 100) * 2.6;
            tx += -pointerX * maxShift;
            ty += -pointerY * maxShift;
        } else {
            pointerX *= 0.85;
            pointerY *= 0.85;
        }

        const pulseScale = effectivePulseStrength > 0 ? pulseLevel * 0.06 * (effectivePulseStrength / 100) : 0;
        applyFilters(currentSettings, currentOverride, { scaleExtra: kbScale + pulseScale, tx, ty });
        activeSession?.step?.({ dtSec, audioEnergy: Math.min(1, prevEnergy), chorusBlend });
        atmosphereLayer.step({ dtSec, paused, chorusBlend });
    };

    const pushMedia = (media) => {
        currentMedia = media;
        activeSession?.setMedia?.(media);
    };
    const setWeProperties = (properties) => { activeSession?.setProperties?.(properties); };
    const setAdaptiveDim = ({ auto = autoDimExtra, night = nightDimExtra } = {}) => {
        const nextAuto = Math.max(0, Math.min(55, Number(auto) || 0));
        const nextNight = Math.max(0, Math.min(30, Number(night) || 0));
        if (nextAuto === autoDimExtra && nextNight === nightDimExtra) return;
        autoDimExtra = nextAuto;
        nightDimExtra = nextNight;
        applyFilters(currentSettings, currentOverride);
    };
    const setAtmosphereOverride = (mode) => {
        atmosphereOverride = mode || null;
        atmosphereLayer.setMode(atmosphereOverride || currentSettings.atmosphere || 'none');
    };
    const setPointer = (nx, ny) => {
        pointerTargetX = Math.max(-1, Math.min(1, Number(nx) || 0));
        pointerTargetY = Math.max(-1, Math.min(1, Number(ny) || 0));
    };
    const getLastStatus = () => lastStatus;

    const dispose = () => {
        generation += 1;
        if (activeAbort) activeAbort.abort();
        if (activeSession) {
            activeSession.dispose();
            activeSession = null;
        }
        for (const [session, timer] of fadingOut) {
            clearTimeout(timer);
            session.dispose();
        }
        fadingOut.clear();
        atmosphereLayer.dispose();
        root.remove();
    };

    return {
        mountWallpaper,
        applyFilters,
        setPaused,
        syncVideoPosition,
        pushFrame,
        pushMedia,
        setWeProperties,
        setAdaptiveDim,
        setAtmosphereOverride,
        setPointer,
        getLastStatus,
        dispose,
    };
};
