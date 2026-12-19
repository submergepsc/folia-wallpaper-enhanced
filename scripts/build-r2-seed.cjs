'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { normalizeCatalog, parseCaptions } = require('../mod/src/main/gallery-importer.cjs');

const root = path.resolve(process.argv[2] || path.join(__dirname, '../../wallpaper-gallery'));
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');
const catalog = JSON.parse(read('worker/catalog.json'));
const captions = parseCaptions(read('dist/gallery-order.mjs'));
const seed = normalizeCatalog(catalog, { captions, dynamicOnly: true });
const output = path.join(__dirname, '../mod/src/main/data/r2-gallery-seed.json');
fs.mkdirSync(path.dirname(output), { recursive: true });
fs.writeFileSync(output, JSON.stringify(seed, null, 2) + '\n');
console.log({ rows: catalog.entries.length, captions: captions.size, dynamic: seed.entries.length,
    originals: seed.entries.filter((e) => e.video).length, previews: seed.entries.filter((e) => e.previewVideo).length });
