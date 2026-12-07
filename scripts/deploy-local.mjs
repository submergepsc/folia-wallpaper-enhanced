import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MOD_DIR = path.join(ROOT, 'mod');
const manifest = JSON.parse(fs.readFileSync(path.join(MOD_DIR, 'mod.json'), 'utf8'));
if (typeof manifest.id !== 'string' || !/^[a-z0-9][a-z0-9-]+$/.test(manifest.id)) {
    throw new Error('Invalid mod ID');
}

const args = process.argv.slice(2);
if (args.length && (args.length !== 2 || args[0] !== '--mods-dir' || !args[1].trim())) {
    throw new Error('Usage: npm run deploy -- [--mods-dir <directory>]');
}
const roaming = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
const modsPath = path.resolve(args[1] || path.join(roaming, 'Folia', 'mods'));

const INCLUDE = [
    'mod.json',
    'main.cjs',
    'client.mjs',
    'preview.jpg',
    'LICENSE',
    'THIRD_PARTY_NOTICES.txt',
    'src',
    'vendor',
];

fs.mkdirSync(modsPath, { recursive: true });
const modsDir = fs.realpathSync.native(modsPath);
const target = path.join(modsDir, manifest.id);
const current = fs.lstatSync(target, { throwIfNoEntry: false });
if (current && (!current.isDirectory() || current.isSymbolicLink())) {
    throw new Error('The installed mod path must be a regular directory.');
}

const staging = fs.mkdtempSync(path.join(modsDir, `.${manifest.id}-deploy-`));
if (path.dirname(fs.realpathSync.native(staging)) !== modsDir) {
    throw new Error('The staging directory is outside the mods directory.');
}
const staged = path.join(staging, 'new');
const backup = path.join(staging, 'previous');
let backedUp = false;
const stamp = Date.now();
try {
    fs.mkdirSync(staged);
    for (const entry of INCLUDE) {
        fs.cpSync(path.join(MOD_DIR, entry), path.join(staged, entry), { recursive: true });
    }
    // Stamp relative ESM imports in deployed copy so Folia hot-reload bypasses Chromium's module cache.
    const stampMjs = (dir) => {
        for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, item.name);
            if (item.isDirectory()) {
                if (item.name !== 'vendor') stampMjs(full);
            } else if (item.isFile() && item.name.endsWith('.mjs')) {
                const raw = fs.readFileSync(full, 'utf8');
                const stamped = raw.replace(/(from\s+['"]\.\.?\/[^'"?]+\.mjs)(['"])/g, `$1?v=${stamp}$2`);
                if (stamped !== raw) fs.writeFileSync(full, stamped, 'utf8');
            }
        }
    };
    stampMjs(staged);
    if (current) {
        fs.renameSync(target, backup);
        backedUp = true;
    }
    try {
        fs.renameSync(staged, target);
    } catch (error) {
        if (backedUp && !fs.existsSync(target)) {
            fs.renameSync(backup, target);
            backedUp = false;
        }
        throw error;
    }
} finally {
    if (path.dirname(fs.realpathSync.native(staging)) === modsDir) {
        fs.rmSync(staging, { recursive: true, force: true });
    }
}
console.log(`Deployed ${manifest.id} to ${target} (cache stamp: ${stamp})`);
