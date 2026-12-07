/**
 * Lightweight, cancellable, IndexedDB + memory cached video frame thumbnailer.
 * Captures a single 240x135 cover-cropped JPEG frame from local/WE video URLs,
 * caches it persistently in IndexedDB (survives Folia restarts), and immediately
 * releases the <video> element to keep CPU/GPU/RAM usage minimal.
 */

const MAX_MEM_CACHE = 120;
const MAX_CONCURRENCY = 1;
const THUMB_W = 240;
const THUMB_H = 135;
const CAPTURE_TIMEOUT_MS = 5000;
const JOB_YIELD_MS = 60;

const IDB_NAME = 'fwe-thumb-cache-v1';
const IDB_STORE = 'thumbs';

export const CORS_FALLBACK = '__CORS_FALLBACK__';

const thumbCache = new Map();
const failedUrls = new Set();
const inflight = new Map();
const queue = [];
let activeCount = 0;
let sharedCanvas = null;
let idbPromise = null;

/**
 * Loopback ports and capability prefixes change when the media server restarts.
 * Keep the wallpaper ID, file path and asset revision in the cache key.
 */
const stableCacheKey = (url) => {
    try {
        const u = new URL(url);
        if (u.protocol === 'http:' && u.hostname === '127.0.0.1' && /^\/[a-f0-9]{32}\/[fi]\//.test(u.pathname)) {
            return `${u.pathname.slice(33)}${u.search}`;
        }
        return `${u.origin}${u.pathname}${u.search}`;
    } catch {
        return String(url || '');
    }
};

const openIdb = () => {
    if (idbPromise) return idbPromise;
    if (typeof indexedDB === 'undefined') {
        idbPromise = Promise.resolve(null);
        return idbPromise;
    }
    idbPromise = new Promise((resolve) => {
        try {
            const req = indexedDB.open(IDB_NAME, 1);
            req.onupgradeneeded = () => {
                const db = req.result;
                if (!db.objectStoreNames.contains(IDB_STORE)) {
                    db.createObjectStore(IDB_STORE);
                }
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => resolve(null);
        } catch {
            resolve(null);
        }
    });
    return idbPromise;
};

const readIdb = async (key) => {
    const db = await openIdb();
    if (!db) return null;
    return new Promise((resolve) => {
        try {
            const tx = db.transaction(IDB_STORE, 'readonly');
            const req = tx.objectStore(IDB_STORE).get(key);
            req.onsuccess = () => resolve(typeof req.result === 'string' ? req.result : null);
            req.onerror = () => resolve(null);
        } catch {
            resolve(null);
        }
    });
};

const writeIdb = async (key, dataUrl) => {
    if (!dataUrl || dataUrl === CORS_FALLBACK) return;
    const db = await openIdb();
    if (!db) return;
    try {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put(dataUrl, key);
    } catch {}
};

const getCanvas = () => {
    if (!sharedCanvas && typeof document !== 'undefined') {
        sharedCanvas = document.createElement('canvas');
        sharedCanvas.width = THUMB_W;
        sharedCanvas.height = THUMB_H;
    }
    return sharedCanvas;
};

const rememberThumb = (key, dataUrl) => {
    if (thumbCache.size >= MAX_MEM_CACHE) {
        const oldestKey = thumbCache.keys().next().value;
        if (oldestKey !== undefined) thumbCache.delete(oldestKey);
    }
    thumbCache.set(key, dataUrl);
};

export const getCachedVideoThumb = (url) => {
    if (!url) return null;
    const key = stableCacheKey(url);
    const hit = thumbCache.get(key);
    if (!hit) return null;
    thumbCache.delete(key);
    thumbCache.set(key, hit);
    return hit;
};

const drawCoverFrame = (video) => {
    const canvas = getCanvas();
    if (!canvas) return null;
    const vw = video.videoWidth || 0;
    const vh = video.videoHeight || 0;
    if (vw <= 0 || vh <= 0) return null;

    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    const scale = Math.max(THUMB_W / vw, THUMB_H / vh);
    const sw = THUMB_W / scale;
    const sh = THUMB_H / scale;
    const sx = (vw - sw) / 2;
    const sy = (vh - sh) / 2;

    ctx.clearRect(0, 0, THUMB_W, THUMB_H);
    ctx.drawImage(video, sx, sy, sw, sh, 0, 0, THUMB_W, THUMB_H);
    try {
        return canvas.toDataURL('image/jpeg', 0.65);
    } catch (err) {
        if (err && (err.name === 'SecurityError' || /tainted/i.test(String(err.message || '')))) {
            return CORS_FALLBACK;
        }
        return null;
    }
};

const captureSingleFrame = (url) => new Promise((resolve) => {
    if (typeof document === 'undefined' || !url) {
        resolve(null);
        return;
    }

    const video = document.createElement('video');
    video.muted = true;
    video.defaultMuted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.crossOrigin = 'anonymous';

    let settled = false;
    let seekAttempted = false;

    const finish = (result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        video.onloadedmetadata = null;
        video.onloadeddata = null;
        video.onseeked = null;
        video.onerror = null;
        try {
            video.pause();
            video.removeAttribute('src');
            video.load();
        } catch {}
        resolve(result);
    };

    const grab = () => {
        if (settled) return;
        const dataUrl = drawCoverFrame(video);
        finish(dataUrl || null);
    };

    const timer = setTimeout(() => finish(null), CAPTURE_TIMEOUT_MS);

    video.onloadedmetadata = () => {
        if (settled) return;
        const dur = Number(video.duration);
        if (!seekAttempted && Number.isFinite(dur) && dur > 0.35) {
            seekAttempted = true;
            const target = Math.min(0.6, Math.max(0.2, dur * 0.1));
            try {
                video.currentTime = target;
                return;
            } catch {}
        }
        if (video.readyState >= 2) grab();
    };

    video.onseeked = () => {
        if (video.readyState >= 2) grab();
    };

    video.onloadeddata = () => {
        if (!seekAttempted) grab();
    };

    video.onerror = () => finish(null);

    try {
        video.src = url;
        video.load();
    } catch {
        finish(null);
    }
});

const pumpQueue = () => {
    while (activeCount < MAX_CONCURRENCY && queue.length > 0) {
        const job = queue.shift();
        if (!job) break;
        if (job.isCancelled?.()) {
            inflight.delete(job.key);
            job.resolve(null);
            continue;
        }
        activeCount += 1;
        captureSingleFrame(job.url)
            .then((res) => {
                if (res) {
                    rememberThumb(job.key, res);
                    void writeIdb(job.key, res);
                } else {
                    failedUrls.add(job.key);
                }
                job.resolve(res);
            })
            .catch(() => {
                failedUrls.add(job.key);
                job.resolve(null);
            })
            .finally(() => {
                activeCount -= 1;
                inflight.delete(job.key);
                if (activeCount === 0 && queue.length === 0 && sharedCanvas) {
                    sharedCanvas.width = 0;
                    sharedCanvas.height = 0;
                    sharedCanvas = null;
                }
                if (queue.length > 0) setTimeout(pumpQueue, JOB_YIELD_MS);
            });
    }
};

const purgeCancelledJobs = () => {
    for (let i = queue.length - 1; i >= 0; i -= 1) {
        if (queue[i]?.isCancelled?.()) {
            const [dropped] = queue.splice(i, 1);
            inflight.delete(dropped.key);
            dropped.resolve(null);
        }
    }
};

export const requestVideoThumb = async (url, isCancelled = null) => {
    if (!url) return null;
    const key = stableCacheKey(url);
    const cached = thumbCache.get(key);
    if (cached) return cached;
    if (failedUrls.has(key)) return null;

    // Check persistent IndexedDB cache before spawning a <video> decoder
    const persisted = await readIdb(key);
    if (persisted) {
        rememberThumb(key, persisted);
        return persisted;
    }
    if (isCancelled?.()) return null;

    const existing = inflight.get(key);
    if (existing) return existing;

    const promise = new Promise((resolve) => {
        queue.push({ key, url, resolve, isCancelled });
        pumpQueue();
    });
    inflight.set(key, promise);
    return promise;
};

const applyThumbResult = (thumbEl, fileUrl, placeholderEl, result) => {
    if (!result || !thumbEl.isConnected) return;
    if (placeholderEl && placeholderEl.parentNode === thumbEl) {
        placeholderEl.remove();
    }
    if (result === CORS_FALLBACK) {
        const v = document.createElement('video');
        v.muted = true;
        v.defaultMuted = true;
        v.playsInline = true;
        v.preload = 'metadata';
        v.src = `${fileUrl}#t=0.5`;
        v.style.cssText = 'width:100%;height:100%;object-fit:cover;display:block;pointer-events:none;';
        thumbEl.insertBefore(v, thumbEl.firstChild);
        return;
    }
    const img = document.createElement('img');
    img.alt = '';
    img.decoding = 'async';
    img.src = result;
    img.style.cssText = 'width:100%;height:100%;object-fit:cover;display:block;';
    thumbEl.insertBefore(img, thumbEl.firstChild);
};

/**
 * Creates a viewport-aware observer manager that queues video thumbnail captures
 * only when a card scrolls into view, and cancels unstarted jobs on disconnect.
 */
export const createVideoThumbLoader = (scrollRoot = null) => {
    let cancelled = false;
    const isCancelled = () => cancelled;
    const callbacks = new WeakMap();
    const observer = typeof IntersectionObserver === 'function'
        ? new IntersectionObserver((entries) => {
            if (cancelled) return;
            for (const entry of entries) {
                if (!entry.isIntersecting) continue;
                const fn = callbacks.get(entry.target);
                if (fn) {
                    callbacks.delete(entry.target);
                    observer.unobserve(entry.target);
                    fn();
                }
            }
        }, {
            root: scrollRoot,
            rootMargin: '80px 0px',
            threshold: 0.01,
        })
        : null;

    const attach = (thumbEl, fileUrl, placeholderEl = null) => {
        if (!fileUrl || cancelled) return;
        const cached = getCachedVideoThumb(fileUrl);
        if (cached) {
            applyThumbResult(thumbEl, fileUrl, placeholderEl, cached);
            return;
        }
        const key = stableCacheKey(fileUrl);
        if (failedUrls.has(key)) return;

        const run = () => {
            if (cancelled || !thumbEl.isConnected) return;
            void requestVideoThumb(fileUrl, isCancelled).then((res) => {
                if (!cancelled) applyThumbResult(thumbEl, fileUrl, placeholderEl, res);
            });
        };

        if (observer) {
            callbacks.set(thumbEl, run);
            observer.observe(thumbEl);
        } else {
            run();
        }
    };

    const disconnect = () => {
        cancelled = true;
        purgeCancelledJobs();
        try { observer?.disconnect(); } catch {}
    };

    return { attach, disconnect };
};
