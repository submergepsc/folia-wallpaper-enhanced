const VERTEX_SHADER = `
attribute vec2 a_pos;
void main() {
    gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

export const BUILTIN_SHADERS = [
    {
        id: 'shader:aurora',
        title: '极光流影 · Aurora',
        kind: 'shader',
        origin: 'shader',
        source: 'builtin-shader',
        tags: ['shader', 'aurora', 'audio'],
        status: 'ready',
        fragmentSource: `
precision mediump float;
uniform float u_time;
uniform vec2 u_resolution;
uniform float u_energy;
uniform float u_chorus;

void main() {
    vec2 uv = gl_FragCoord.xy / max(u_resolution, vec2(1.0));
    float t = u_time * (0.28 + u_chorus * 0.14);
    float w1 = sin(uv.x * 3.8 + t + sin(uv.y * 2.4 - t * 0.6));
    float w2 = cos(uv.x * 5.2 - t * 1.1 + uv.y * 3.1);
    float ribbon = smoothstep(-0.35, 0.85, w1 * 0.55 + w2 * 0.45);
    vec3 night = vec3(0.03, 0.05, 0.11);
    vec3 teal = vec3(0.06, 0.68, 0.62);
    vec3 violet = vec3(0.45, 0.24, 0.82);
    vec3 col = mix(night, mix(teal, violet, uv.x * 0.7 + 0.2 * sin(t)), ribbon * (0.65 + u_energy * 0.55));
    col += vec3(0.12, 0.18, 0.28) * pow(max(0.0, 1.0 - abs(uv.y - 0.52) * 2.2), 2.0) * (0.4 + u_energy);
    gl_FragColor = vec4(col, 1.0);
}
`,
    },
    {
        id: 'shader:nebula',
        title: '声波星云 · Nebula',
        kind: 'shader',
        origin: 'shader',
        source: 'builtin-shader',
        tags: ['shader', 'nebula', 'space'],
        status: 'ready',
        fragmentSource: `
precision mediump float;
uniform float u_time;
uniform vec2 u_resolution;
uniform float u_energy;
uniform float u_chorus;

void main() {
    vec2 uv = (gl_FragCoord.xy - 0.5 * u_resolution) / max(min(u_resolution.x, u_resolution.y), 1.0);
    float r = length(uv);
    float a = atan(uv.y, uv.x);
    float t = u_time * 0.35;
    float swirl = sin(a * 4.0 + r * 7.0 - t * 2.0) * 0.5 + 0.5;
    float rings = sin(r * 12.0 - t * 3.0 - u_energy * 4.0) * 0.5 + 0.5;
    vec3 c1 = vec3(0.05, 0.03, 0.12);
    vec3 c2 = vec3(0.75, 0.22, 0.52);
    vec3 c3 = vec3(0.18, 0.52, 0.95);
    float glow = exp(-r * (2.2 - u_energy * 0.7 - u_chorus * 0.3));
    vec3 col = c1 + mix(c2, c3, swirl) * glow * (0.75 + rings * 0.45);
    gl_FragColor = vec4(col, 1.0);
}
`,
    },
    {
        id: 'shader:ocean',
        title: '霓虹海浪 · Neon Ocean',
        kind: 'shader',
        origin: 'shader',
        source: 'builtin-shader',
        tags: ['shader', 'ocean', 'wave'],
        status: 'ready',
        fragmentSource: `
precision mediump float;
uniform float u_time;
uniform vec2 u_resolution;
uniform float u_energy;
uniform float u_chorus;

void main() {
    vec2 uv = gl_FragCoord.xy / max(u_resolution, vec2(1.0));
    float t = u_time * 0.55;
    float wave = 0.0;
    for (int i = 1; i <= 4; i++) {
        float fi = float(i);
        wave += sin(uv.x * (2.5 * fi) + t * (0.7 + fi * 0.25) + uv.y * 3.0) / fi;
    }
    float band = smoothstep(0.0, 0.22, abs(uv.y - 0.5 + wave * (0.08 + u_energy * 0.06)));
    vec3 deep = vec3(0.02, 0.07, 0.16);
    vec3 foam = vec3(0.12, 0.82, 0.96);
    vec3 sunset = vec3(0.92, 0.36, 0.58);
    vec3 sky = mix(deep, sunset, smoothstep(0.4, 1.0, uv.y) * (0.45 + u_chorus * 0.25));
    vec3 col = mix(foam, sky, band);
    gl_FragColor = vec4(col, 1.0);
}
`,
    },
];

const compileShader = (gl, type, source) => {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        const info = gl.getShaderInfoLog(shader) || 'Shader compile error';
        gl.deleteShader(shader);
        throw new Error(info.trim());
    }
    return shader;
};

export const createShaderLayer = ({ fragmentSource, staticMode = false, paused = false }) => {
    const wrap = document.createElement('div');
    wrap.style.cssText = 'position:absolute;inset:0;opacity:0;';

    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;';
    wrap.appendChild(canvas);

    const gl = canvas.getContext('webgl', { alpha: false, antialias: false, powerPreference: 'low-power' });
    if (!gl) {
        wrap.remove();
        throw new Error('WebGL context unavailable');
    }

    let program = null;
    let vs = null;
    let fs = null;
    let buf = null;
    try {
        vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
        fs = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSource);
        program = gl.createProgram();
        gl.attachShader(program, vs);
        gl.attachShader(program, fs);
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
            throw new Error(gl.getProgramInfoLog(program) || 'Shader link failed');
        }
        buf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    } catch (err) {
        if (program) gl.deleteProgram(program);
        if (vs) gl.deleteShader(vs);
        if (fs) gl.deleteShader(fs);
        if (buf) gl.deleteBuffer(buf);
        wrap.remove();
        throw err;
    }

    const posLoc = gl.getAttribLocation(program, 'a_pos');
    const uTime = gl.getUniformLocation(program, 'u_time');
    const uRes = gl.getUniformLocation(program, 'u_resolution');
    const uEnergy = gl.getUniformLocation(program, 'u_energy');
    const uChorus = gl.getUniformLocation(program, 'u_chorus');

    let isPaused = paused;
    let elapsed = 0;
    let energy = 0;
    let chorus = 0;
    let disposed = false;

    const drawFrame = (dtSec = 0) => {
        if (disposed) return;
        const w = Math.max(2, Math.floor((wrap.clientWidth || 640) * 0.75));
        const h = Math.max(2, Math.floor((wrap.clientHeight || 360) * 0.75));
        if (canvas.width !== w || canvas.height !== h) {
            canvas.width = w;
            canvas.height = h;
            gl.viewport(0, 0, w, h);
        }
        if (!isPaused && !staticMode) elapsed += dtSec;
        gl.useProgram(program);
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.enableVertexAttribArray(posLoc);
        gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);
        if (uTime) gl.uniform1f(uTime, elapsed);
        if (uRes) gl.uniform2f(uRes, canvas.width, canvas.height);
        if (uEnergy) gl.uniform1f(uEnergy, energy);
        if (uChorus) gl.uniform1f(uChorus, chorus);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };

    const ready = Promise.resolve().then(() => drawFrame(0));

    return {
        el: wrap,
        ready,
        video: null,
        pause() { isPaused = true; },
        resume() { isPaused = false; },
        step({ dtSec = 1 / 60, audioEnergy = 0, chorusBlend = 0 } = {}) {
            energy = audioEnergy;
            chorus = chorusBlend;
            drawFrame(dtSec);
        },
        dispose() {
            if (disposed) return;
            disposed = true;
            try {
                gl.deleteBuffer(buf);
                gl.deleteProgram(program);
                gl.deleteShader(vs);
                gl.deleteShader(fs);
                gl.getExtension('WEBGL_lose_context')?.loseContext();
            } catch {}
            wrap.remove();
        },
    };
};
