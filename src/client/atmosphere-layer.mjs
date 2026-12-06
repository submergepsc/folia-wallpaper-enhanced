/**
 * Lightweight Canvas 2D foreground atmosphere particle layer (snow / rain / dust).
 * Sits above the wallpaper and below lyrics; zero work when disabled or in staticMode.
 */
export const createAtmosphereLayer = (parent, { staticMode = false } = {}) => {
    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;display:none;';
    parent.appendChild(canvas);

    const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
    let mode = 'none';
    let particles = [];
    let disposed = false;

    const resetParticles = (count) => {
        particles = Array.from({ length: count }, () => ({
            x: Math.random(),
            y: Math.random(),
            r: 0.6 + Math.random() * 2.2,
            speed: 0.15 + Math.random() * 0.45,
            drift: (Math.random() - 0.5) * 0.18,
            alpha: 0.25 + Math.random() * 0.55,
        }));
    };

    const setMode = (nextMode) => {
        const clean = ['snow', 'rain', 'dust'].includes(nextMode) ? nextMode : 'none';
        if (clean === mode) return;
        mode = clean;
        if (mode === 'none' || staticMode) {
            canvas.style.display = 'none';
            particles = [];
            return;
        }
        canvas.style.display = 'block';
        resetParticles(mode === 'rain' ? 75 : mode === 'snow' ? 60 : 45);
    };

    const step = ({ dtSec = 1 / 60, paused = false, chorusBlend = 0 } = {}) => {
        if (disposed || staticMode || mode === 'none' || !ctx) return;
        const w = Math.max(1, parent.clientWidth || 640);
        const h = Math.max(1, parent.clientHeight || 360);
        if (canvas.width !== w || canvas.height !== h) {
            canvas.width = w;
            canvas.height = h;
        }
        ctx.clearRect(0, 0, w, h);
        const boost = 1 + chorusBlend * 0.45;

        for (let i = 0; i < particles.length; i += 1) {
            const p = particles[i];
            if (!paused) {
                if (mode === 'rain') {
                    p.y += dtSec * (0.9 + p.speed * 1.1) * boost;
                    p.x += dtSec * 0.12 * boost;
                } else if (mode === 'snow') {
                    p.y += dtSec * (0.06 + p.speed * 0.12) * boost;
                    p.x += dtSec * (p.drift * 0.22);
                } else {
                    p.y -= dtSec * (0.02 + p.speed * 0.05) * boost;
                    p.x += dtSec * (p.drift * 0.12);
                }
                if (p.y > 1.05) { p.y = -0.05; p.x = Math.random(); }
                if (p.y < -0.05) { p.y = 1.05; p.x = Math.random(); }
                if (p.x > 1.05) p.x = -0.05;
                if (p.x < -0.05) p.x = 1.05;
            }

            const px = p.x * w;
            const py = p.y * h;
            if (mode === 'rain') {
                ctx.strokeStyle = `rgba(210, 230, 255, ${(p.alpha * 0.45).toFixed(2)})`;
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.moveTo(px, py);
                ctx.lineTo(px + 3, py + 14);
                ctx.stroke();
            } else if (mode === 'snow') {
                ctx.fillStyle = `rgba(255, 255, 255, ${(p.alpha * 0.7).toFixed(2)})`;
                ctx.beginPath();
                ctx.arc(px, py, p.r, 0, Math.PI * 2);
                ctx.fill();
            } else {
                ctx.fillStyle = `rgba(255, 240, 200, ${(p.alpha * (0.45 + chorusBlend * 0.3)).toFixed(2)})`;
                ctx.beginPath();
                ctx.arc(px, py, p.r * 0.9, 0, Math.PI * 2);
                ctx.fill();
            }
        }
    };

    const dispose = () => {
        disposed = true;
        particles = [];
        canvas.remove();
    };

    return { setMode, step, dispose };
};
