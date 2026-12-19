import { filterWallpapers, songMatchKeys, evaluateSmartCollection } from '../shared/schema.mjs';
import { createRemoteControls, kindLabel, choice } from './remote-controls.mjs';
import { createVideoThumbLoader } from './video-thumb.mjs';

const REASON_LABEL = {
    locked: '手动锁定',
    timeline: '歌曲时间轴',
    'binding:song': '歌曲专属绑定',
    'binding:song:collection': '歌曲专属合集',
    'binding:song:smart-collection': '歌曲专属智能合集',
    'binding:album': '专辑绑定',
    'binding:album:collection': '专辑合集',
    'binding:album:smart-collection': '专辑智能合集',
    'binding:artist': '歌手绑定',
    'binding:artist:collection': '歌手合集',
    'binding:artist:smart-collection': '歌手智能合集',
    fixed: '指定壁纸',
    collection: '当前合集轮换',
    'smart-collection': '智能合集轮换',
    default: '全库轮换',
    'fallback:all': '合集为空 · 回退全库',
    'history:prev': '历史回退',
    'history:next': '历史前进',
    empty: '暂无可用壁纸',
};

const KIND_LABEL = {
    'we-scene': 'WE 场景',
    'we-web': 'WE 网页',
    'we-video': 'WE 视频',
    video: '本地视频',
    image: '本地图片',
    'animated-image': '本地动图',
    shader: 'GLSL 着色器',
};

const THEME_STATUS = {
    loading: '正在提取配色',
    applied: '跟随主题已生效',
    user: '已让位给手动选择的主题',
    host: 'Folia 或其他模组的主题优先',
    'no-colors': '当前素材无可用配色',
    unavailable: '宿主主题接口不可用',
};

const el = (tag, style = '', text = '') => {
    const node = document.createElement(tag);
    if (style) node.style.cssText = style;
    if (text) node.textContent = text;
    return node;
};

const CARD_STYLE = 'display:flex;flex-direction:column;gap:8px;padding:10px 12px;border-radius:10px;background:color-mix(in srgb,currentColor 4.5%,transparent);border:1px solid color-mix(in srgb,currentColor 11%,transparent);';
const CARD_TITLE_STYLE = 'font-size:11px;font-weight:700;letter-spacing:0.04em;opacity:0.78;padding-bottom:6px;border-bottom:1px solid color-mix(in srgb,currentColor 10%,transparent);display:flex;justify-content:space-between;align-items:center;';
const INPUT_STYLE = 'padding:5px 8px;border-radius:6px;border:1px solid color-mix(in srgb,currentColor 20%,transparent);background:color-mix(in srgb,currentColor 6%,transparent);color:inherit;font-size:12px;';
const SELECT_STYLE = 'padding:4px 8px;border-radius:6px;border:1px solid color-mix(in srgb,currentColor 20%,transparent);background:color-mix(in srgb,currentColor 6%,transparent);color:inherit;font-size:12px;';

const makeSectionCard = (title, badge = '') => {
    const card = el('div', CARD_STYLE);
    const head = el('div', CARD_TITLE_STYLE);
    head.appendChild(el('span', '', title));
    if (badge) head.appendChild(el('span', 'font-weight:500;opacity:0.7;font-size:10px;', badge));
    card.appendChild(head);
    const body = el('div', 'display:flex;flex-direction:column;gap:8px;');
    card.appendChild(body);
    return { card, body };
};

const btn = (label, onClick, variant = 'default') => {
    const style = variant === 'primary'
        ? 'padding:5px 10px;border-radius:6px;border:1px solid #4338ca;background:#4f46e5;color:#ffffff;font-size:12px;font-weight:500;cursor:pointer;'
        : variant === 'danger'
            ? 'padding:5px 10px;border-radius:6px;border:1px solid #b91c1c;background:#dc2626;color:#ffffff;font-size:12px;font-weight:500;cursor:pointer;'
            : 'padding:5px 10px;border-radius:6px;border:1px solid color-mix(in srgb,currentColor 18%,transparent);background:color-mix(in srgb,currentColor 8%,transparent);color:inherit;font-size:12px;cursor:pointer;';
    const b = el('button', style, label);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
};

export const mountSettingsPanel = (container, panelCtx, controller) => {
    let disposed = false;
    let activeTab = 'current';
    let query = '';
    let sourceFilter = 'all';
    let kindFilter = 'all';
    let statusFilter = 'all';
    let libraryPage = 0;
    const focusableFields = new Map();
    let onlyFavorites = false;
    let statusMessage = '';
    let draftColName = '';
    let draftSmartName = '';
    let draftSmartQuery = '';
    let draftSmartOrigin = 'all';
    let draftSmartRating = '0';
    let wePropsCache = { id: null, properties: [], overrides: {} };
    let diagCache = null;
    let exportBuffer = '';
    let shaderDraftName = '';
    let shaderDraftCode = `precision mediump float;
uniform float u_time;
uniform vec2 u_resolution;
uniform float u_energy;
void main(){
  vec2 uv = gl_FragCoord.xy / max(u_resolution, vec2(1.0));
  gl_FragColor = vec4(0.1 + 0.4 * sin(u_time + uv.x * 3.0), 0.15 + u_energy * 0.5, 0.35 + 0.4 * uv.y, 1.0);
}`;

    const root = el('div', 'display:flex;flex-direction:column;gap:10px;font-size:12px;color:inherit;');
    const styleEl = document.createElement('style');
    styleEl.textContent = `
        .fwe-root option { background: Canvas; color: CanvasText; }
        .fwe-root button:hover { filter: brightness(1.06); }
        .fwe-root input[type="range"] { accent-color: #4f46e5; }
        .fwe-root input[type="checkbox"] { accent-color: #4f46e5; width: 15px; height: 15px; cursor: pointer; }
    `;
    root.className = 'fwe-root';
    container.appendChild(styleEl);
    container.appendChild(root);

    const setStatus = (msg) => {
        statusMessage = msg;
        render();
    };

    const runAction = async (fn, okText = '') => {
        try {
            const res = await fn();
            if (okText) statusMessage = okText;
            return res;
        } catch (err) {
            statusMessage = `操作失败：${err?.message || err}`;
        } finally {
            if (!disposed) render();
        }
    };

    const controls = createRemoteControls({
        el, btn, controller, runAction, report: (text) => { statusMessage = text; }, render: () => render(),
    });
    let configSourceId = 'r2-default';

    const ensureWeProps = (wp) => {
        if (!wp || wp.origin !== 'we') {
            wePropsCache = { id: null, properties: [], overrides: {} };
            return;
        }
        if (wePropsCache.id === wp.id) return;
        wePropsCache = { id: wp.id, properties: [], overrides: {} };
        void controller.getWeProperties(wp.id).then((res) => {
            if (disposed || wePropsCache.id !== wp.id) return;
            wePropsCache = { id: wp.id, properties: res?.properties || [], overrides: res?.overrides || {} };
            render();
        }).catch(() => {});
    };

    const renderTabs = () => {
        const bar = el('div', 'display:flex;gap:6px;flex-wrap:wrap;border-bottom:1px solid color-mix(in srgb,currentColor 12%,transparent);padding-bottom:8px;');
        const tabs = [
            ['current', '当前背景'],
            ['library', '壁纸库'],
            ['collections', '合集与绑定'],
            ['rotation', '轮换与预设'],
            ['diagnostics', '配置与诊断'],
        ];
        for (const [id, label] of tabs) {
            bar.appendChild(btn(label, () => {
                activeTab = id;
                if (id === 'diagnostics') {
                    void controller.getDiagnostics().then((d) => { diagCache = d; if (!disposed) render(); }).catch(() => {});
                }
                render();
            }, activeTab === id ? 'primary' : 'default'));
        }
        return bar;
    };

    const renderCurrentTab = () => {
        const wrap = el('div', 'display:flex;flex-direction:column;gap:10px;');
        const snap = controller.getRuntimeState();
        const wp = snap.currentWallpaper;
        const song = snap.currentSong;
        ensureWeProps(wp);

        const card = el('div', 'display:flex;gap:12px;align-items:center;padding:10px;border-radius:8px;background:color-mix(in srgb,currentColor 5.5%,transparent);');
        if (wp?.previewUrl) {
            const img = el('img', 'width:96px;height:60px;object-fit:cover;border-radius:6px;flex-shrink:0;background:#111;');
            img.src = wp.previewUrl;
            card.appendChild(img);
        }
        const meta = el('div', 'display:flex;flex-direction:column;gap:4px;min-width:0;flex:1;');
        meta.appendChild(el('div', 'font-weight:600;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;', wp ? wp.title : '未选中壁纸'));
        meta.appendChild(el('div', 'opacity:0.75;', wp
            ? `${kindLabel(wp, KIND_LABEL)} · 命中原因：${REASON_LABEL[snap.reason] || snap.reason}`
            : '请先在「壁纸库」扫描 Wallpaper Engine 或导入本地图片/视频'));
        if (song?.title) {
            meta.appendChild(el('div', 'opacity:0.65;', `当前播放：${song.title}${song.artist ? ` - ${song.artist}` : ''}`));
        }
        card.appendChild(meta);
        wrap.appendChild(card);

        const controls = el('div', 'display:flex;gap:6px;flex-wrap:wrap;');
        controls.appendChild(btn('上一张', () => runAction(() => controller.prevWallpaper())));
        controls.appendChild(btn('下一张', () => runAction(() => controller.nextWallpaper(), '已切换到下一张')));
        controls.appendChild(btn(snap.lockedId ? '解除锁定' : '锁定当前', () => runAction(() => controller.toggleLock()), snap.lockedId ? 'primary' : 'default'));
        if (wp) {
            const isFav = snap.state.favorites.includes(wp.id);
            controls.appendChild(btn(isFav ? '取消收藏' : '收藏', () => runAction(() => controller.toggleFavorite(wp.id))));
            controls.appendChild(btn('拉黑并跳过', () => runAction(async () => {
                await controller.toggleBlacklist(wp.id);
                await controller.nextWallpaper();
            }, '已加入黑名单'), 'danger'));
        }
        wrap.appendChild(controls);

        if (wp && song) {
            const keys = songMatchKeys(song);
            const bindRow = el('div', 'display:flex;gap:6px;flex-wrap:wrap;align-items:center;');
            bindRow.appendChild(el('span', 'opacity:0.75;', '快速绑定：'));
            if (keys.songKey) {
                bindRow.appendChild(btn('当前歌曲', () => runAction(() => controller.upsertBinding({
                    scope: 'song', matchKey: keys.songKey, label: keys.label, target: { type: 'wallpaper', id: wp.id },
                }), `已绑定到歌曲「${keys.label}」`)));
            }
            if (keys.albumKey) {
                bindRow.appendChild(btn('当前专辑', () => runAction(() => controller.upsertBinding({
                    scope: 'album', matchKey: keys.albumKey, label: song.album, target: { type: 'wallpaper', id: wp.id },
                }), `已绑定到专辑「${song.album}」`)));
            }
            if (keys.artistKey) {
                bindRow.appendChild(btn('当前歌手', () => runAction(() => controller.upsertBinding({
                    scope: 'artist', matchKey: keys.artistKey, label: song.artist, target: { type: 'wallpaper', id: wp.id },
                }), `已绑定到歌手「${song.artist}」`)));
            }
            wrap.appendChild(bindRow);
        }

        // Per-wallpaper tuning
        if (wp) {
            const ov = snap.state.perWallpaper?.[wp.id] || { fit: 'cover', focusX: 50, focusY: 50, dimOffset: 0, speed: 1, videoSync: false, videoOffsetSec: 0 };
            const saveOv = (patch) => runAction(() => controller.setPerWallpaper(wp.id, { ...ov, ...patch }));
            const box = el('div', 'display:flex;flex-direction:column;gap:6px;padding:8px;border-radius:8px;background:color-mix(in srgb,currentColor 4%,transparent);border:1px solid color-mix(in srgb,currentColor 10%,transparent);');
            const head = el('div', 'display:flex;justify-content:space-between;align-items:center;');
            head.appendChild(el('span', 'font-weight:600;', '单张壁纸精调'));
            head.appendChild(btn('恢复默认', () => runAction(() => controller.setPerWallpaper(wp.id, null), '已恢复单张默认参数')));
            box.appendChild(head);

            const addTuningRow = (label, ctrl) => {
                const r = el('div', 'display:flex;justify-content:space-between;align-items:center;gap:8px;');
                r.appendChild(el('span', 'opacity:0.8;', label));
                r.appendChild(ctrl);
                box.appendChild(r);
            };

            const fitSel = el('select', 'padding:3px 6px;border-radius:5px;background:color-mix(in srgb,currentColor 6%,transparent);color:inherit;border:1px solid color-mix(in srgb,currentColor 20%,transparent);font-size:12px;');
            for (const [v, t] of [['cover', '铺满裁剪'], ['contain', '完整显示'], ['blur-fill', '竖图模糊填充']]) {
                const o = document.createElement('option');
                o.value = v; o.textContent = t;
                if (ov.fit === v) o.selected = true;
                fitSel.appendChild(o);
            }
            fitSel.addEventListener('change', () => { void saveOv({ fit: fitSel.value }); });
            addTuningRow('独立适配模式', fitSel);

            const mkSlider = (val, min, max, step, suffix, onCommit) => {
                const row = el('div', 'display:flex;align-items:center;gap:6px;');
                const inp = el('input', 'width:110px;');
                inp.type = 'range'; inp.min = String(min); inp.max = String(max); inp.step = String(step); inp.value = String(val);
                const lbl = el('span', 'width:42px;text-align:right;opacity:0.8;', `${val}${suffix}`);
                inp.addEventListener('input', () => { lbl.textContent = `${inp.value}${suffix}`; });
                inp.addEventListener('change', () => { void onCommit(Number(inp.value)); });
                row.appendChild(inp); row.appendChild(lbl);
                return row;
            };
            addTuningRow('焦点 Y（人物居中）', mkSlider(ov.focusY, 0, 100, 5, '%', (v) => saveOv({ focusY: v })));
            addTuningRow('独立亮度微调', mkSlider(ov.dimOffset, -40, 50, 5, '%', (v) => saveOv({ dimOffset: v })));

            const meta = snap.state.wallpaperMeta?.[wp.id] || { rating: 0, customTags: [] };
            const starRow = el('div', 'display:flex;gap:3px;align-items:center;');
            for (let s = 1; s <= 5; s += 1) {
                const active = (meta.rating || 0) >= s;
                const sb = btn(active ? '★' : '☆', () => runAction(() => controller.setWallpaperMeta(wp.id, { rating: meta.rating === s ? 0 : s })));
                sb.style.padding = '2px 6px';
                if (active) sb.style.color = '#fbbf24';
                starRow.appendChild(sb);
            }
            addTuningRow('星级评分', starRow);

            const tagBox = el('div', 'display:flex;gap:4px;align-items:center;');
            const tagInput = el('input', 'width:130px;padding:3px 6px;border-radius:5px;border:1px solid color-mix(in srgb,currentColor 20%,transparent);background:color-mix(in srgb,currentColor 6%,transparent);color:inherit;font-size:11px;');
            tagInput.placeholder = '标签（逗号分隔）';
            tagInput.value = (meta.customTags || []).join(', ');
            tagBox.appendChild(tagInput);
            tagBox.appendChild(btn('存标签', () => runAction(() => {
                const customTags = tagInput.value.split(/[,，\s]+/).map((t) => t.trim()).filter(Boolean);
                return controller.setWallpaperMeta(wp.id, { customTags });
            }, '标签已保存')));
            addTuningRow('自定义标签', tagBox);
            if (wp.kind === 'video' || wp.kind === 'we-video') {
                addTuningRow('独立视频倍速', mkSlider(ov.speed, 0.25, 2, 0.05, 'x', (v) => saveOv({ speed: v })));
                const syncChk = document.createElement('input');
                syncChk.type = 'checkbox';
                syncChk.checked = ov.videoSync === true;
                syncChk.addEventListener('change', () => { void saveOv({ videoSync: syncChk.checked }); });
                addTuningRow('跟随歌曲进度同步', syncChk);
                if (ov.videoSync) {
                    addTuningRow('同步时间偏移', mkSlider(ov.videoOffsetSec, -30, 30, 0.5, 's', (v) => saveOv({ videoOffsetSec: v })));
                }
            }
            wrap.appendChild(box);
        }

        // Wallpaper Engine user properties panel
        if (wp && wp.origin === 'we' && wePropsCache.id === wp.id && wePropsCache.properties.length > 0) {
            const pBox = el('div', 'display:flex;flex-direction:column;gap:6px;padding:8px;border-radius:8px;background:color-mix(in srgb,currentColor 4%,transparent);border:1px solid color-mix(in srgb,currentColor 10%,transparent);');
            const pHead = el('div', 'display:flex;justify-content:space-between;align-items:center;');
            pHead.appendChild(el('span', 'font-weight:600;', `WE 壁纸属性（${wePropsCache.properties.length}）`));
            pHead.appendChild(btn('重置 WE 属性', () => runAction(async () => {
                await controller.resetWeProperties(wp.id);
                wePropsCache.overrides = {};
            }, 'WE 属性已重置')));
            pBox.appendChild(pHead);

            for (const prop of wePropsCache.properties.slice(0, 20)) {
                const cur = wePropsCache.overrides[prop.key] ?? prop.defaultValue;
                const row = el('div', 'display:flex;justify-content:space-between;align-items:center;gap:8px;');
                row.appendChild(el('span', 'opacity:0.85;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;', prop.label));
                const commit = (val) => {
                    wePropsCache.overrides[prop.key] = val;
                    void controller.setWeProperties(wp.id, { [prop.key]: val });
                };
                if (prop.type === 'bool') {
                    const cb = document.createElement('input');
                    cb.type = 'checkbox';
                    cb.checked = Boolean(cur);
                    cb.addEventListener('change', () => commit(cb.checked));
                    row.appendChild(cb);
                } else if (prop.type === 'slider') {
                    const inp = el('input', 'width:110px;');
                    inp.type = 'range'; inp.min = String(prop.min); inp.max = String(prop.max); inp.step = String(prop.step); inp.value = String(cur);
                    inp.addEventListener('change', () => commit(Number(inp.value)));
                    row.appendChild(inp);
                } else if (prop.type === 'combo') {
                    const sel = el('select', 'padding:3px 6px;border-radius:5px;background:color-mix(in srgb,currentColor 6%,transparent);color:inherit;border:1px solid color-mix(in srgb,currentColor 20%,transparent);font-size:12px;');
                    for (const opt of prop.options) {
                        const o = document.createElement('option');
                        o.value = opt.value; o.textContent = opt.label;
                        if (String(cur) === opt.value) o.selected = true;
                        sel.appendChild(o);
                    }
                    sel.addEventListener('change', () => commit(sel.value));
                    row.appendChild(sel);
                } else {
                    const inp = el('input', 'width:120px;padding:3px 6px;border-radius:5px;background:color-mix(in srgb,currentColor 6%,transparent);color:inherit;border:1px solid color-mix(in srgb,currentColor 20%,transparent);font-size:11px;');
                    inp.value = String(cur ?? '');
                    inp.addEventListener('change', () => commit(inp.value));
                    row.appendChild(inp);
                }
                pBox.appendChild(row);
            }
            wrap.appendChild(pBox);
        }

        return wrap;
    };

    const renderLibraryTab = () => {
        const wrap = el('div', 'display:flex;flex-direction:column;gap:8px;');
        const importRow = el('div', 'display:flex;gap:6px;flex-wrap:wrap;');
        const formatImportSummary = (prefix, r) => {
            const parts = [`新增 ${r.added || 0}`];
            if (r.replaced > 0) parts.push(`替换 ${r.replaced}`);
            if (r.skippedConflicts > 0) parts.push(`跳过同名 ${r.skippedConflicts}`);
            if (r.duplicates > 0) parts.push(`重复 ${r.duplicates}`);
            if (r.truncated) parts.push('已达扫描上限');
            return `${prefix}：${parts.join('，')}`;
        };
        importRow.appendChild(btn('打开宽屏画廊', () => controller.openGallery(), 'primary'));
        importRow.appendChild(btn('批量导入图片或视频', () => runAction(async () => {
            const r = await controller.pickLocal({ folder: false });
            if (!r?.canceled) setStatus(formatImportSummary('导入完成', r));
        }), 'primary'));
        importRow.appendChild(btn('导入文件夹', () => runAction(async () => {
            const r = await controller.pickLocal({ folder: true });
            if (!r?.canceled) setStatus(formatImportSummary('文件夹导入', r));
        })));
        importRow.appendChild(btn('导入并监听文件夹', () => runAction(async () => {
            const r = await controller.pickLocal({ folder: true, watch: true });
            if (!r?.canceled) setStatus(formatImportSummary('已导入并开启热监听', r));
        })));
        importRow.appendChild(btn('导入 WE 本地文件', () => runAction(async () => {
            const r = await controller.importWeLocal();
            setStatus(`已导入 ${r.added} 项 WE 本地文件，重复 ${r.duplicates} 项`);
        })));
        const includeWe = controller.getRuntimeState().state.includeWe !== false;
        const hiddenCount = Array.isArray(controller.getRuntimeState().state.hiddenIds) ? controller.getRuntimeState().state.hiddenIds.length : 0;
        importRow.appendChild(btn(includeWe ? 'WE 库：已开启' : 'WE 库：已关闭', () => runAction(async () => {
            await controller.setIncludeWe(!includeWe);
            setStatus(!includeWe ? '已开启 Wallpaper Engine 壁纸库' : '已关闭 Wallpaper Engine 壁纸库');
        }), includeWe ? 'default' : 'primary'));
        if (hiddenCount > 0) {
            importRow.appendChild(btn(`恢复隐藏 (${hiddenCount})`, () => runAction(async () => {
                const r = await controller.clearHiddenWallpapers();
                setStatus(`已恢复 ${r?.restored || hiddenCount} 项被隐藏的壁纸`);
            }), 'primary'));
        }
        importRow.appendChild(btn('重新扫描', () => runAction(() => controller.refreshLibrary(true), '壁纸库已刷新')));
        importRow.appendChild(btn('清理失效引用', () => runAction(async () => {
            const r = await controller.pruneMissingLocal();
            setStatus(r?.removedMissing > 0 ? `已清理 ${r.removedMissing} 条失效本地引用` : '没有失效的本地引用');
        })));
        wrap.appendChild(importRow);
        const current = controller.getRuntimeState();
        const remoteCard = makeSectionCard('云端壁纸', (current.counts.remote || 0) + ' 项');
        const remoteActions = el('div', 'display:flex;gap:6px;flex-wrap:wrap;');
        controls.actions(remoteActions, current);
        remoteCard.body.appendChild(remoteActions);
        if (current.remote) controls.sources(remoteCard.body, current.remote);
        wrap.appendChild(remoteCard.card);

        const watched = controller.getRuntimeState().state.watchedFolders || [];
        if (watched.length > 0) {
            const wBox = el('div', 'display:flex;flex-direction:column;gap:4px;padding:6px 8px;border-radius:6px;background:rgba(99,102,241,0.1);');
            wBox.appendChild(el('div', 'font-size:11px;font-weight:600;', `热监听文件夹（${watched.length}）· 放入新图/视频自动入库`));
            for (const dir of watched) {
                const r = el('div', 'display:flex;justify-content:space-between;align-items:center;gap:6px;font-size:11px;');
                r.appendChild(el('span', 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;', dir));
                r.appendChild(btn('取消监听', () => runAction(() => controller.removeWatchedFolder(dir), '已取消监听'), 'danger'));
                wBox.appendChild(r);
            }
            wrap.appendChild(wBox);
        }

        const filterRow = el('div', 'display:flex;gap:6px;flex-wrap:wrap;align-items:center;');
        const search = el('input', 'flex:1;min-width:120px;padding:5px 8px;border-radius:6px;border:1px solid color-mix(in srgb,currentColor 20%,transparent);background:color-mix(in srgb,currentColor 6%,transparent);color:inherit;font-size:12px;');
        search.type = 'search';
        search.placeholder = '搜索标题、标签或 Workshop ID';
        search.setAttribute('aria-label', '搜索壁纸');
        search.value = query;
        focusableFields.set('librarySearch', search);
        filterRow.appendChild(search);

        const results = el('div', 'display:flex;flex-direction:column;gap:8px;');
        let libThumbLoader = null;
        const drawResults = () => {
            if (libThumbLoader) {
                libThumbLoader.disconnect();
                libThumbLoader = null;
            }
            results.replaceChildren();
            const snap = controller.getRuntimeState();
            const matches = filterWallpapers(snap.items, {
                query, source: sourceFilter, kind: kindFilter, status: statusFilter,
                favorites: onlyFavorites ? snap.state.favorites : null,
                excludeBlacklist: snap.state.blacklist,
                wallpaperMeta: snap.state.wallpaperMeta,
            });
            const pageSize = 48;
            const pages = Math.max(1, Math.ceil(matches.length / pageSize));
            libraryPage = Math.min(libraryPage, pages - 1);
            const blCount = (snap.state.blacklist || []).length;
            const summary = `匹配 ${matches.length} 项，共 ${snap.items.length} 项${snap.counts.missing ? `，${snap.counts.missing} 项失效` : ''}${blCount ? `（已隐藏 ${blCount} 项黑名单）` : ''}`;
            results.appendChild(el('div', 'opacity:0.8;', summary));
            if (!matches.length) return;

            const grid = el('div', 'display:grid;grid-template-columns:repeat(auto-fill,minmax(124px,1fr));gap:8px;max-height:360px;overflow:auto;padding-right:4px;');
            libThumbLoader = createVideoThumbLoader(grid);
            const favorites = new Set(snap.state.favorites);
            for (const item of matches.slice(libraryPage * pageSize, (libraryPage + 1) * pageSize)) {
                const missing = item.status === 'missing';
                const selected = snap.currentWallpaper?.id === item.id;
                const tile = el('div', 'display:flex;flex-direction:column;gap:4px;padding:5px;border-radius:8px;background:color-mix(in srgb,currentColor 5%,transparent);');
                const apply = btn('', () => runAction(async () => {
                    if (panelCtx.settings.get().mode === 'fixed') {
                        panelCtx.settings.set({ fixedWallpaperId: item.id });
                    }
                    await controller.selectExplicit(item.id);
                }), selected ? 'primary' : 'default');
                apply.style.cssText += 'display:flex;flex-direction:column;gap:4px;width:100%;padding:3px;min-width:0;text-align:left;';
                apply.disabled = missing;
                apply.title = item.title;
                apply.setAttribute('aria-pressed', String(selected));
                const thumb = el('div', 'height:72px;width:100%;border-radius:4px;overflow:hidden;background:#111;display:flex;align-items:center;justify-content:center;');
                if (item.previewUrl) {
                    const image = el('img', 'width:100%;height:100%;object-fit:cover;');
                    image.alt = '';
                    image.loading = 'lazy';
                    image.src = item.previewUrl;
                    thumb.appendChild(image);
                } else {
                    const placeholder = el('span', 'opacity:0.7;', missing ? '文件已失效' : (kindLabel(item, KIND_LABEL)));
                    thumb.appendChild(placeholder);
                    if (!missing && item.origin !== 'remote' && (item.kind === 'video' || item.kind === 'we-video') && item.fileUrl) {
                        libThumbLoader.attach(thumb, item.fileUrl, placeholder);
                    }
                }
                apply.appendChild(thumb);
                apply.appendChild(el('span', 'display:block;width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;', item.title));
                tile.appendChild(apply);

                const actions = el('div', 'display:flex;flex-wrap:wrap;gap:4px;');
                const favoriteLabel = favorites.has(item.id) ? '取消收藏' : '收藏';
                const favorite = btn(favorites.has(item.id) ? '★' : '☆', () => runAction(() => controller.toggleFavorite(item.id)));
                favorite.title = favoriteLabel;
                favorite.setAttribute('aria-label', `${favoriteLabel} ${item.title}`);
                actions.appendChild(favorite);
                if (item.origin === 'local') {
                    if (missing) {
                        actions.appendChild(btn('重新定位', () => runAction(async () => {
                            const result = await controller.relinkLocal(item.id);
                            if (result?.relinked) setStatus('已重新定位，收藏与绑定继续生效');
                        }), 'primary'));
                    }
                    const remove = btn('移除', () => runAction(() => controller.removeLocal(item.id), '已移除本地引用'));
                    remove.setAttribute('aria-label', `移除 ${item.title}`);
                    actions.appendChild(remove);
                }
                tile.appendChild(actions);
                grid.appendChild(tile);
            }
            results.appendChild(grid);
            if (pages > 1) {
                const pager = el('div', 'display:flex;align-items:center;justify-content:space-between;gap:8px;');
                const prev = btn('上一页', () => { libraryPage -= 1; drawResults(); });
                const next = btn('下一页', () => { libraryPage += 1; drawResults(); });
                prev.disabled = libraryPage === 0;
                next.disabled = libraryPage + 1 === pages;
                pager.appendChild(prev);
                pager.appendChild(el('span', '', `第 ${libraryPage + 1} / ${pages} 页`));
                pager.appendChild(next);
                results.appendChild(pager);
            }
        };

        const updateFilter = () => { libraryPage = 0; drawResults(); };
        search.addEventListener('input', () => { query = search.value; updateFilter(); });
        const addFilter = (label, options, value, onChange) => {
            const select = el('select', 'padding:5px 6px;border-radius:6px;background:#30323a;color:inherit;font-size:12px;');
            select.setAttribute('aria-label', label);
            for (const [key, title] of options) {
                const option = el('option', '', title);
                option.value = key;
                option.selected = key === value;
                select.appendChild(option);
            }
            select.addEventListener('change', () => { onChange(select.value); updateFilter(); });
            filterRow.appendChild(select);
        };
        addFilter('素材来源', [['all', '全部来源'], ['we', 'Wallpaper Engine'], ['local', '本地文件'], ['remote', '云端壁纸'], ['shader', 'GLSL 着色器']], sourceFilter, (value) => { sourceFilter = value; });
        addFilter('素材类型', [['all', '全部类型'], ['image', '图片与动图'], ['video', '视频'], ['we-scene', 'WE 场景'], ['we-web', 'WE 网页'], ['shader', 'GLSL 着色器']], kindFilter, (value) => { kindFilter = value; });
        addFilter('素材状态', [['all', '全部状态'], ['ready', '可用'], ['missing', '已失效']], statusFilter, (value) => { statusFilter = value; });
        const favoriteToggle = btn('仅看收藏', () => {
            onlyFavorites = !onlyFavorites;
            favoriteToggle.setAttribute('aria-pressed', String(onlyFavorites));
            favoriteToggle.style.background = onlyFavorites ? 'rgba(99,102,241,0.85)' : 'color-mix(in srgb,currentColor 9%,transparent)';
            updateFilter();
        }, onlyFavorites ? 'primary' : 'default');
        favoriteToggle.setAttribute('aria-pressed', String(onlyFavorites));
        filterRow.appendChild(favoriteToggle);
        wrap.appendChild(filterRow);
        wrap.appendChild(results);
        drawResults();
        return wrap;
    };

    const renderCollectionsTab = () => {
        const wrap = el('div', 'display:flex;flex-direction:column;gap:10px;');
        const snap = controller.getRuntimeState();

        const createRow = el('div', 'display:flex;gap:6px;');
        const nameInput = el('input', 'flex:1;padding:5px 8px;border-radius:6px;border:1px solid color-mix(in srgb,currentColor 20%,transparent);background:color-mix(in srgb,currentColor 6%,transparent);color:inherit;font-size:12px;');
        nameInput.placeholder = '新建合集名称';
        nameInput.value = draftColName;
        nameInput.addEventListener('input', () => { draftColName = nameInput.value; });
        createRow.appendChild(nameInput);
        createRow.appendChild(btn('创建合集', () => runAction(async () => {
            const name = nameInput.value.trim();
            if (!name) { nameInput.focus(); throw new Error('请先输入合集名称'); }
            const seedIds = snap.currentWallpaper ? [snap.currentWallpaper.id] : [];
            await controller.saveCollection({ name, wallpaperIds: seedIds });
            draftColName = '';
            nameInput.value = '';
        }, '合集已创建'), 'primary'));
        wrap.appendChild(createRow);

        wrap.appendChild(el('div', 'font-weight:600;', `手动合集（${snap.state.collections.length}）`));
        for (const col of snap.state.collections) {
            const row = el('div', 'display:flex;justify-content:space-between;align-items:center;padding:6px 8px;border-radius:6px;background:color-mix(in srgb,currentColor 5%,transparent);gap:6px;');
            row.appendChild(el('span', '', `${col.name}（${col.wallpaperIds.length} 项）`));
            const ops = el('div', 'display:flex;gap:4px;flex-wrap:wrap;');
            if (snap.currentWallpaper) {
                ops.appendChild(btn('+当前壁纸', () => runAction(() => controller.addToCollection(col.id, [snap.currentWallpaper.id]), `已加入「${col.name}」`)));
            }
            const isActive = panelCtx.settings.get().activeCollectionId === col.id;
            ops.appendChild(btn(isActive ? '生效中' : '设为轮换池', () => {
                panelCtx.settings.set({ activeCollectionId: isActive ? '' : col.id });
                render();
            }, isActive ? 'primary' : 'default'));
            if (snap.currentSong?.artist) {
                const { artistKey } = songMatchKeys(snap.currentSong);
                if (artistKey) {
                    ops.appendChild(btn('绑当前歌手', () => runAction(() => controller.upsertBinding({
                        scope: 'artist', matchKey: artistKey, label: snap.currentSong.artist, target: { type: 'collection', id: col.id },
                    }), `已将歌手「${snap.currentSong.artist}」绑定到合集「${col.name}」`)));
                }
            }
            ops.appendChild(btn('删除', () => runAction(() => controller.deleteCollection(col.id), '合集已删除'), 'danger'));
            row.appendChild(ops);
            wrap.appendChild(row);
        }

        // Smart Collections
        const smartList = snap.state.smartCollections || [];
        wrap.appendChild(el('div', 'font-weight:600;margin-top:4px;', `智能合集（${smartList.length}）`));
        const smRow = el('div', 'display:flex;gap:6px;flex-wrap:wrap;');
        const smName = el('input', 'flex:1;min-width:110px;padding:5px 8px;border-radius:6px;border:1px solid color-mix(in srgb,currentColor 20%,transparent);background:color-mix(in srgb,currentColor 6%,transparent);color:inherit;font-size:12px;');
        smName.placeholder = '智能合集名（如：夜间视频）';
        smName.value = draftSmartName;
        smName.addEventListener('input', () => { draftSmartName = smName.value; });
        const smOrigin = el('select', 'padding:5px 6px;border-radius:6px;border:1px solid color-mix(in srgb,currentColor 20%,transparent);background:color-mix(in srgb,currentColor 6%,transparent);color:inherit;font-size:12px;');
        for (const [v, t] of [['all', '任意来源'], ['we', '仅 WE'], ['local', '仅本地'], ['remote', '仅云端壁纸'], ['shader', '仅 Shader']]) {
            const o = document.createElement('option'); o.value = v; o.textContent = t;
            if (v === draftSmartOrigin) o.selected = true;
            smOrigin.appendChild(o);
        }
        smOrigin.addEventListener('change', () => { draftSmartOrigin = smOrigin.value; });
        const smQuery = el('input', 'width:128px;padding:5px 8px;border-radius:6px;border:1px solid color-mix(in srgb,currentColor 20%,transparent);background:color-mix(in srgb,currentColor 6%,transparent);color:inherit;font-size:12px;');
        smQuery.placeholder = '关键词/标签（留空不限）';
        smQuery.value = draftSmartQuery;
        smQuery.addEventListener('input', () => { draftSmartQuery = smQuery.value; });
        const smRating = el('select', 'padding:5px 6px;border-radius:6px;border:1px solid color-mix(in srgb,currentColor 20%,transparent);background:color-mix(in srgb,currentColor 6%,transparent);color:inherit;font-size:12px;');
        for (const [v, t] of [['0', '任意星级'], ['3', '3星+'], ['4', '4星+'], ['5', '仅5星']]) {
            const o = document.createElement('option'); o.value = v; o.textContent = t;
            if (v === draftSmartRating) o.selected = true;
            smRating.appendChild(o);
        }
        smRating.addEventListener('change', () => { draftSmartRating = smRating.value; });
        smRow.appendChild(smName); smRow.appendChild(smOrigin); smRow.appendChild(smQuery); smRow.appendChild(smRating);
        smRow.appendChild(btn('创建智能合集', () => runAction(async () => {
            const name = smName.value.trim();
            if (!name) { smName.focus(); throw new Error('请先输入智能合集名称'); }
            await controller.saveSmartCollection({
                name,
                rules: { origin: smOrigin.value, query: smQuery.value.trim(), kinds: [], tags: [], onlyFavorites: false, minRating: Number(smRating.value) || 0 },
            });
            draftSmartName = ''; draftSmartQuery = ''; draftSmartOrigin = 'all'; draftSmartRating = '0';
            smName.value = ''; smQuery.value = ''; smOrigin.value = 'all'; smRating.value = '0';
        }, '智能合集已创建'), 'primary'));
        wrap.appendChild(smRow);

        const ORIGIN_LABEL = { all: '全部来源', we: '仅 WE', local: '仅本地', remote: '仅云端壁纸', shader: '仅 Shader' };
        const formatSmartRules = (rules = {}) => {
            const parts = [ORIGIN_LABEL[rules.origin] || '全部来源'];
            if (Number(rules.minRating) > 0) parts.push(`≥${rules.minRating}星`);
            if (rules.onlyFavorites) parts.push('仅收藏');
            if (rules.query) parts.push(`关键词: ${rules.query}`);
            if (Array.isArray(rules.tags) && rules.tags.length) parts.push(`标签: ${rules.tags.join(',')}`);
            return parts.join(' · ');
        };

        for (const sc of smartList) {
            const matched = evaluateSmartCollection(sc, snap.items, {
                favorites: snap.state.favorites,
                blacklist: snap.state.blacklist,
                wallpaperMeta: snap.state.wallpaperMeta || {},
            });
            const row = el('div', 'display:flex;justify-content:space-between;align-items:center;padding:6px 8px;border-radius:6px;background:rgba(99,102,241,0.12);gap:6px;');
            const info = el('div', 'display:flex;flex-direction:column;gap:2px;min-width:0;');
            info.appendChild(el('span', 'font-weight:500;', `✦ ${sc.name}（动态命中 ${matched.length} 项）`));
            info.appendChild(el('span', 'font-size:11px;opacity:0.72;', formatSmartRules(sc.rules)));
            row.appendChild(info);
            const ops = el('div', 'display:flex;gap:4px;');
            const isActive = panelCtx.settings.get().activeCollectionId === sc.id;
            ops.appendChild(btn(isActive ? '生效中' : '设为轮换池', () => {
                panelCtx.settings.set({ activeCollectionId: isActive ? '' : sc.id });
                render();
            }, isActive ? 'primary' : 'default'));
            if (snap.currentSong?.artist) {
                const { artistKey } = songMatchKeys(snap.currentSong);
                if (artistKey) {
                    ops.appendChild(btn('绑当前歌手', () => runAction(() => controller.upsertBinding({
                        scope: 'artist', matchKey: artistKey, label: snap.currentSong.artist, target: { type: 'smart-collection', id: sc.id },
                    }), `已将歌手「${snap.currentSong.artist}」绑定到智能合集「${sc.name}」`)));
                }
            }
            ops.appendChild(btn('删除', () => runAction(() => controller.deleteSmartCollection(sc.id), '智能合集已删除'), 'danger'));
            row.appendChild(ops);
            wrap.appendChild(row);
        }

        // Song Timelines
        const tlList = snap.state.timelines || [];
        wrap.appendChild(el('div', 'font-weight:600;margin-top:4px;', `歌曲背景时间轴（${tlList.length}）`));
        if (snap.currentSong && snap.currentWallpaper) {
            const keys = songMatchKeys(snap.currentSong);
            if (keys.songKey) {
                const tlAddRow = el('div', 'display:flex;gap:6px;align-items:center;flex-wrap:wrap;');
                const secInput = el('input', 'width:68px;padding:4px 6px;border-radius:6px;border:1px solid color-mix(in srgb,currentColor 20%,transparent);background:color-mix(in srgb,currentColor 6%,transparent);color:inherit;font-size:12px;');
                secInput.type = 'number'; secInput.min = '0'; secInput.value = '0'; secInput.placeholder = '秒';
                const atmosSel = el('select', 'padding:4px 6px;border-radius:6px;border:1px solid color-mix(in srgb,currentColor 20%,transparent);background:color-mix(in srgb,currentColor 6%,transparent);color:inherit;font-size:12px;');
                for (const [v, t] of [['', '保持氛围'], ['none', '无氛围'], ['snow', '微雪'], ['rain', '细雨'], ['dust', '浮尘']]) {
                    const o = document.createElement('option'); o.value = v; o.textContent = t; atmosSel.appendChild(o);
                }
                tlAddRow.appendChild(el('span', 'opacity:0.75;', '在第'));
                tlAddRow.appendChild(secInput);
                tlAddRow.appendChild(el('span', 'opacity:0.75;', '秒切换当前壁纸'));
                tlAddRow.appendChild(atmosSel);
                tlAddRow.appendChild(btn('添加节点', () => runAction(async () => {
                    const existing = tlList.find((t) => t.songKey === keys.songKey);
                    const cue = { atSec: Math.max(0, Number(secInput.value) || 0), wallpaperId: snap.currentWallpaper.id, atmosphere: atmosSel.value || null };
                    const cues = [...(existing?.cues || []), cue];
                    await controller.saveTimeline({ id: existing?.id, songKey: keys.songKey, label: keys.label, cues });
                }, '时间轴节点已保存')));
                wrap.appendChild(tlAddRow);
            }
        }
        for (const tl of tlList) {
            const row = el('div', 'display:flex;justify-content:space-between;align-items:center;padding:5px 8px;border-radius:6px;background:color-mix(in srgb,currentColor 5%,transparent);gap:6px;');
            row.appendChild(el('span', '', `${tl.label || tl.songKey}（${tl.cues.length} 个时间点：${tl.cues.map((c) => `${c.atSec}s`).join(', ')}）`));
            row.appendChild(btn('删除', () => runAction(() => controller.deleteTimeline(tl.id), '时间轴已删除'), 'danger'));
            wrap.appendChild(row);
        }

        wrap.appendChild(el('div', 'font-weight:600;margin-top:4px;', `音乐绑定规则（${snap.state.bindings.length}）`));
        for (const rule of snap.state.bindings) {
            const row = el('div', 'display:flex;justify-content:space-between;align-items:center;padding:6px 8px;border-radius:6px;background:color-mix(in srgb,currentColor 5%,transparent);gap:6px;');
            row.appendChild(el('span', rule.enabled === false ? 'opacity:0.45;text-decoration:line-through;' : '', `[${rule.scope}] ${rule.label || rule.matchKey} → ${rule.target.type}:${rule.target.id.slice(0, 14)}`));
            const ops = el('div', 'display:flex;gap:4px;');
            ops.appendChild(btn(rule.enabled === false ? '启用' : '禁用', () => runAction(() => controller.toggleBinding(rule.id))));
            ops.appendChild(btn('删除', () => runAction(() => controller.deleteBinding(rule.id), '绑定已删除'), 'danger'));
            row.appendChild(ops);
            wrap.appendChild(row);
        }

        if (snap.state.blacklist.length > 0) {
            const byId = new Map(snap.items.map((it) => [it.id, it]));
            wrap.appendChild(el('div', 'font-weight:600;margin-top:4px;', `黑名单（${snap.state.blacklist.length}）`));
            for (const wid of snap.state.blacklist) {
                const row = el('div', 'display:flex;justify-content:space-between;align-items:center;padding:5px 8px;border-radius:6px;background:rgba(220,38,38,0.12);');
                row.appendChild(el('span', '', byId.get(wid)?.title || wid));
                row.appendChild(btn('移出黑名单', () => runAction(() => controller.toggleBlacklist(wid), '已移出黑名单')));
                wrap.appendChild(row);
            }
        }
        return wrap;
    };

    const renderRotationTab = () => {
        const wrap = el('div', 'display:flex;flex-direction:column;gap:12px;');
        const snap = controller.getRuntimeState();
        const curSettings = panelCtx.settings.get();

        const addRowTo = (parent, label, control, hint = '') => {
            const r = el('div', 'display:flex;justify-content:space-between;align-items:center;gap:10px;min-height:26px;');
            const left = el('div', 'display:flex;flex-direction:column;gap:1px;min-width:0;');
            left.appendChild(el('span', 'font-size:12px;opacity:0.9;', label));
            if (hint) left.appendChild(el('span', 'font-size:10px;opacity:0.58;', hint));
            r.appendChild(left);
            r.appendChild(control);
            parent.appendChild(r);
        };

        const mkSelectParam = (key, options, fallback) => {
            const s = el('select', SELECT_STYLE);
            const cur = curSettings[key] ?? fallback;
            for (const [v, t] of options) {
                const o = document.createElement('option');
                o.value = v; o.textContent = t;
                if (String(cur) === String(v)) o.selected = true;
                s.appendChild(o);
            }
            s.addEventListener('change', () => { panelCtx.settings.set({ [key]: s.value }); render(); });
            return s;
        };

        const mkRangeParam = (key, min, max, step, fallback, unit = '') => {
            const box = el('div', 'display:flex;align-items:center;gap:6px;flex-shrink:0;');
            const cur = Number(curSettings[key] ?? fallback);
            const inp = el('input', 'width:112px;cursor:pointer;');
            inp.type = 'range'; inp.min = String(min); inp.max = String(max); inp.step = String(step); inp.value = String(cur);
            const val = el('span', 'width:42px;text-align:right;font-variant-numeric:tabular-nums;opacity:0.78;', `${cur}${unit}`);
            inp.addEventListener('input', () => { val.textContent = `${inp.value}${unit}`; panelCtx.settings.set({ [key]: Number(inp.value) }); });
            box.appendChild(inp); box.appendChild(val);
            return box;
        };

        const mkDurationParam = (valueKey, unitKey, fallbackVal, fallbackUnit) => {
            const box = el('div', 'display:flex;align-items:center;gap:6px;flex-shrink:0;');
            const curUnit = curSettings[unitKey] === 'seconds' ? 'seconds' : (curSettings[unitKey] === 'minutes' ? 'minutes' : fallbackUnit);
            const maxVal = curUnit === 'seconds' ? 3600 : 1440;
            const curVal = Number(curSettings[valueKey] ?? fallbackVal);

            const num = el('input', `${INPUT_STYLE}width:68px;text-align:right;font-variant-numeric:tabular-nums;`);
            num.type = 'number';
            num.min = '1';
            num.max = String(maxVal);
            num.step = '1';
            num.value = String(curVal);
            num.addEventListener('change', () => {
                const parsed = Math.max(1, Math.min(maxVal, Math.round(Number(num.value) || fallbackVal)));
                num.value = String(parsed);
                panelCtx.settings.set({ [valueKey]: parsed });
            });

            const unitSel = el('select', SELECT_STYLE);
            for (const [v, t] of [['seconds', '秒'], ['minutes', '分钟']]) {
                const o = document.createElement('option');
                o.value = v; o.textContent = t;
                if (curUnit === v) o.selected = true;
                unitSel.appendChild(o);
            }
            unitSel.addEventListener('change', () => {
                panelCtx.settings.set({ [unitKey]: unitSel.value });
                render();
            });

            box.appendChild(num);
            box.appendChild(unitSel);
            return box;
        };

        const mkCheckParam = (key, fallback) => {
            const cb = document.createElement('input');
            cb.type = 'checkbox';
            cb.checked = Boolean(curSettings[key] ?? fallback);
            cb.addEventListener('change', () => { panelCtx.settings.set({ [key]: cb.checked }); render(); });
            return cb;
        };

        // 1. 轮换规则卡片
        const rotCard = makeSectionCard('轮换规则', curSettings.mode === 'fixed' ? '固定模式' : '自动轮换');
        if (curSettings.mode !== 'fixed') {
            addRowTo(rotCard.body, '随机策略', mkSelectParam('strategy', [
                ['shuffle-bag', '洗牌袋（整轮不重复）'],
                ['color-match', '封面色系匹配'],
                ['deterministic', '确定性随机'],
                ['sequential', '顺序轮换'],
            ], 'shuffle-bag'));
        }
        addRowTo(rotCard.body, '播放模式', mkSelectParam('mode', [
            ['random', '自动轮换'],
            ['fixed', '指定壁纸'],
        ], 'random'));
        if (curSettings.mode === 'fixed' && !curSettings.fixedWallpaperId) {
            rotCard.body.appendChild(el('div', 'font-size:11px;opacity:0.7;padding:4px 8px;border-radius:6px;background:color-mix(in srgb,currentColor 6%,transparent);', '请在「壁纸库」中点选一张要固定的壁纸'));
        }
        if (curSettings.mode !== 'fixed') {
            const trigger = curSettings.reshuffle ?? 'song';
            addRowTo(rotCard.body, '轮换触发', mkSelectParam('reshuffle', [
                ['song', '每次切歌'],
                ['media', '视频播完 N 次 / 图片停留'],
                ['interval', '固定时间间隔'],
                ['hour', '每小时'],
            ], 'song'));
            if (trigger === 'media') {
                addRowTo(rotCard.body, '视频播放次数', mkRangeParam('videoPlayCount', 1, 10, 1, 1, '次'), '视频完整播放 N 轮后切换');
                addRowTo(rotCard.body, '图片/场景停留', mkDurationParam('imageDurationValue', 'imageDurationUnit', 3, 'minutes'), '支持按秒或分钟定时切换');
            } else if (trigger === 'interval') {
                addRowTo(rotCard.body, '固定切换间隔', mkDurationParam('intervalValue', 'intervalUnit', 5, 'minutes'), '支持按秒或分钟定时切换');
            }
        }
        addRowTo(rotCard.body, '暂停时同步暂停', mkCheckParam('syncPause', true));
        addRowTo(rotCard.body, '视频跟随歌曲进度', mkCheckParam('videoSync', false));
        wrap.appendChild(rotCard.card);

        // 2. 画面与调色卡片
        const visualCard = makeSectionCard('画面与调色', '适配 · 遮罩 · 色彩');
        addRowTo(visualCard.body, '画面适配', mkSelectParam('fit', [
            ['cover', '铺满裁剪 (Cover)'],
            ['contain', '完整显示 (Contain)'],
            ['blur-fill', '竖图模糊填充'],
        ], 'cover'));
        addRowTo(visualCard.body, '模糊度', mkRangeParam('blurPx', 0, 24, 1, 0, 'px'));
        addRowTo(visualCard.body, '全局压暗', mkRangeParam('dim', 0, 85, 1, 25, '%'));
        addRowTo(visualCard.body, '歌词区局部压暗', mkRangeParam('lyricBandDim', 0, 80, 5, 0, '%'));
        addRowTo(visualCard.body, '歌词区位置', mkSelectParam('lyricBandPos', [['top', '顶部'], ['center', '居中'], ['bottom', '底部']], 'center'));
        addRowTo(visualCard.body, '暗角强度', mkRangeParam('vignette', 0, 100, 5, 30, '%'));
        addRowTo(visualCard.body, '饱和度', mkRangeParam('saturation', 0, 200, 5, 100, '%'));
        addRowTo(visualCard.body, '对比度', mkRangeParam('contrast', 50, 180, 5, 100, '%'));
        addRowTo(visualCard.body, '色温偏移（冷 ↔ 暖）', mkRangeParam('temperature', -100, 100, 5, 0, ''));
        addRowTo(visualCard.body, '胶片颗粒', mkRangeParam('filmGrain', 0, 100, 5, 0, '%'));
        wrap.appendChild(visualCard.card);

        // 3. 动态与氛围特效卡片
        const fxCard = makeSectionCard('动态与氛围特效', '转场 · 粒子 · 音频响应');
        addRowTo(fxCard.body, '切图转场', mkSelectParam('transition', [
            ['fade', '柔和淡入'],
            ['zoom-fade', '缩放溶解'],
            ['blur-fade', '模糊溶解'],
            ['slide-up', '轻推切换'],
            ['none', '无转场'],
        ], 'fade'));
        addRowTo(fxCard.body, '前景氛围粒子', mkSelectParam('atmosphere', [
            ['none', '关闭'],
            ['snow', '微雪缓落'],
            ['rain', '细雨斜织'],
            ['dust', '浮尘星光'],
        ], 'none'));
        addRowTo(fxCard.body, '鼓点推拉', mkRangeParam('pulseStrength', 0, 100, 5, 20, '%'));
        addRowTo(fxCard.body, '鼠标微视差', mkRangeParam('parallaxStrength', 0, 100, 5, 0, '%'));
        addRowTo(fxCard.body, '静态图 Ken Burns 运镜', mkCheckParam('kenBurns', false));
        addRowTo(fxCard.body, '副歌高潮增强', mkCheckParam('chorusBoost', true));
        wrap.appendChild(fxCard.card);

        // 4. 智能与性能卡片
        const perfCard = makeSectionCard('智能与性能', '帧率 · 可读性 · 主题');
        addRowTo(perfCard.body, '渲染帧率上限', mkSelectParam('fpsLimit', [
            ['15', '15 FPS（省电）'],
            ['30', '30 FPS（推荐）'],
            ['60', '60 FPS（流畅）'],
        ], '30'));
        addRowTo(perfCard.body, '自动亮度可读性补偿', mkCheckParam('autoReadability', true), '过亮背景自动微压暗保护歌词');
        addRowTo(perfCard.body, '深夜时段柔和压暗', mkCheckParam('nightSoftDim', false), '19:00–06:00 自动降低刺眼亮度');
        addRowTo(perfCard.body, '播放页快捷换图按钮', mkCheckParam('showProgressButton', true), '进度条旁：左键换图 · 右键锁定');
        addRowTo(perfCard.body, '主题取色', mkSelectParam('themeSource', [
            ['off', '关闭'],
            ['wallpaper', '跟随壁纸'],
            ['cover', '跟随专辑封面'],
        ], 'off'));
        if (THEME_STATUS[snap.themeStatus]) {
            const themeState = el('div', 'opacity:0.75;font-size:11px;', THEME_STATUS[snap.themeStatus]);
            themeState.setAttribute('role', 'status');
            perfCard.body.appendChild(themeState);
        }
        wrap.appendChild(perfCard.card);

        // 5. 场景视觉预设卡片
        const presetCard = makeSectionCard('场景视觉预设', `${(snap.state.presets || []).length} 个已保存`);
        const pWrap = presetCard.body;
        const saveRow = el('div', 'display:flex;gap:6px;');
        const pInput = el('input', 'flex:1;padding:5px 8px;border-radius:6px;border:1px solid color-mix(in srgb,currentColor 20%,transparent);background:color-mix(in srgb,currentColor 6%,transparent);color:inherit;font-size:12px;');
        pInput.placeholder = '输入预设名，保存当前全部画面与特效参数';
        saveRow.appendChild(pInput);
        saveRow.appendChild(btn('保存预设', () => runAction(async () => {
            const name = pInput.value.trim();
            if (!name) return;
            await controller.savePreset({
                name,
                fit: panelCtx.settings.get().fit ?? 'cover',
                blurPx: Number(panelCtx.settings.get().blurPx ?? 0),
                dim: Number(panelCtx.settings.get().dim ?? 25),
                vignette: Number(panelCtx.settings.get().vignette ?? 30),
                saturation: Number(panelCtx.settings.get().saturation ?? 100),
                contrast: Number(panelCtx.settings.get().contrast ?? 100),
                temperature: Number(panelCtx.settings.get().temperature ?? 0),
                filmGrain: Number(panelCtx.settings.get().filmGrain ?? 0),
                transition: panelCtx.settings.get().transition ?? 'fade',
                atmosphere: panelCtx.settings.get().atmosphere ?? 'none',
                pulseStrength: Number(panelCtx.settings.get().pulseStrength ?? 20),
                parallaxStrength: Number(panelCtx.settings.get().parallaxStrength ?? 0),
                kenBurns: Boolean(panelCtx.settings.get().kenBurns ?? false),
                chorusBoost: Boolean(panelCtx.settings.get().chorusBoost ?? true),
                lyricBandDim: Number(panelCtx.settings.get().lyricBandDim ?? 0),
                lyricBandPos: panelCtx.settings.get().lyricBandPos ?? 'center',
            });
            pInput.value = '';
        }, '视觉预设已保存'), 'primary'));
        pWrap.appendChild(saveRow);

        for (const preset of snap.state.presets || []) {
            const row = el('div', 'display:flex;justify-content:space-between;align-items:center;padding:5px 8px;border-radius:6px;background:color-mix(in srgb,currentColor 5%,transparent);');
            row.appendChild(el('span', '', `${preset.name}（${preset.fit}, 压暗 ${preset.dim}%）`));
            const ops = el('div', 'display:flex;gap:4px;');
            ops.appendChild(btn('套用', () => {
                const patch = {};
                for (const k of ['fit', 'blurPx', 'dim', 'vignette', 'saturation', 'contrast', 'temperature', 'filmGrain', 'transition', 'atmosphere', 'pulseStrength', 'parallaxStrength', 'kenBurns', 'chorusBoost', 'lyricBandDim', 'lyricBandPos']) {
                    if (preset[k] !== undefined) patch[k] = preset[k];
                }
                panelCtx.settings.set(patch);
                setStatus(`已套用预设「${preset.name}」`);
            }, 'primary'));
            ops.appendChild(btn('删除', () => runAction(() => controller.deletePreset(preset.id), '预设已删除'), 'danger'));
            row.appendChild(ops);
            pWrap.appendChild(row);
        }
        wrap.appendChild(presetCard.card);
        return wrap;
    };

    const renderDiagnosticsTab = () => {
        const wrap = el('div', 'display:flex;flex-direction:column;gap:10px;');
        const snap = controller.getRuntimeState();
        const diagBox = el('div', 'padding:8px;border-radius:8px;background:color-mix(in srgb,currentColor 5%,transparent);display:flex;flex-direction:column;gap:4px;font-family:monospace;font-size:11px;');
        diagBox.appendChild(el('div', '', `渲染状态: ${snap.renderStatus?.state || 'idle'}${snap.renderStatus?.error ? ` (${snap.renderStatus.error})` : ''}`));
        if (diagCache) {
            diagBox.appendChild(el('div', '', `版本: v${diagCache.version} | 主服务: ${diagCache.serverRunning ? '运行中' : '未启动'}`));
            diagBox.appendChild(el('div', '', `活跃隔离帧: Scene=${diagCache.activeSceneFrames}, Web=${diagCache.activeWebFrames}`));
            diagBox.appendChild(el('div', '', `壁纸数: WE=${diagCache.weCount}, 本地=${diagCache.localCount}`));
            diagBox.appendChild(el('div', '', `数据: 合集=${diagCache.collections}, 绑定=${diagCache.bindings}, 预设=${diagCache.presets}, WE属性=${diagCache.wePropertyOverrides}`));
            diagBox.appendChild(el('div', '', `云端来源 ${diagCache.remoteSourceCount} · 云端壁纸 ${diagCache.remoteCount} 项 · 同步错误 ${diagCache.remoteSyncErrors}`));
            diagBox.appendChild(el('div', '', 'Provider · ' + (diagCache.remoteProviders || []).map((p) => p.id).join(', ')));
            diagBox.appendChild(el('div', '', `云端壁纸缓存 ${(diagCache.remoteCacheBytes / 1048576).toFixed(1)} MiB（含缩略图）`));
            diagBox.appendChild(el('div', '', `存储位置: ${diagCache.stateFile}`));
        }
        wrap.appendChild(diagBox);

        const cfgRow = el('div', 'display:flex;gap:6px;flex-wrap:wrap;');
        cfgRow.appendChild(btn('刷新诊断', () => runAction(async () => { diagCache = await controller.getDiagnostics(); }, '诊断信息已刷新')));
        cfgRow.appendChild(btn('导出配置 JSON', () => runAction(async () => {
            const payload = await controller.exportConfig();
            exportBuffer = JSON.stringify(payload, null, 2);
        }, '已生成脱敏配置 JSON（不含本地路径）'), 'primary'));
        const sources = snap.remote?.sources || [];
        if (sources.length) {
            if (!sources.some((s) => s.id === configSourceId)) configSourceId = sources[0].id;
            cfgRow.appendChild(choice(el, '画廊配置对应来源', sources.map((s) => [s.id, s.name]), configSourceId, (id) => { configSourceId = id; }));
        }
        cfgRow.appendChild(btn('导出画廊 v1', () => runAction(async () => {
            const payload = await controller.exportConfig({ format: 'wallpaper-gallery-config', sourceId: configSourceId });
            exportBuffer = JSON.stringify(payload, null, 2);
        }, '已生成画廊配置 JSON')));
        wrap.appendChild(cfgRow);
        const cacheRow = el('div', 'display:flex;gap:6px;flex-wrap:wrap;align-items:center;');
        cacheRow.appendChild(el('span', '', '媒体缓存上限'));
        cacheRow.appendChild(choice(el, '媒体缓存上限', [0.5, 1, 2, 4, 8].map((n) => [String(n), n + ' GiB']),
            String((diagCache?.remoteCacheLimitBytes || 2 * 1024 ** 3) / 1024 ** 3), (limit) => runAction(async () => {
                await controller.remote('setCacheLimit', { limitBytes: Number(limit) * 1024 ** 3 });
                diagCache = await controller.getDiagnostics();
            })));
        cacheRow.appendChild(btn('清理云端壁纸缓存', () => runAction(async () => {
            const result = await controller.remote('clearCache');
            diagCache = await controller.getDiagnostics();
            statusMessage = `已清理 ${result.removedFiles} 个文件，保留播放中的壁纸`;
        })));
        wrap.appendChild(cacheRow);

        const area = el('textarea', 'width:100%;min-height:110px;padding:6px;border-radius:6px;border:1px solid color-mix(in srgb,currentColor 20%,transparent);background:color-mix(in srgb,currentColor 6%,transparent);color:inherit;font-family:monospace;font-size:11px;');
        area.placeholder = '点击“导出配置 JSON”生成备份，或粘贴导出内容后点击下方导入';
        area.value = exportBuffer;
        area.addEventListener('input', () => { exportBuffer = area.value; });
        focusableFields.set('config', area);
        wrap.appendChild(area);

        const impRow = el('div', 'display:flex;gap:6px;');
        impRow.appendChild(btn('合并导入 JSON', () => runAction(async () => {
            const parsed = JSON.parse(exportBuffer);
            const result = await controller.importConfig(parsed, false, configSourceId);
            statusMessage = result.warning || '配置已合并导入';
        })));
        wrap.appendChild(impRow);

        // Custom GLSL Shader editor
        const shWrap = el('div', 'display:flex;flex-direction:column;gap:6px;margin-top:6px;padding-top:8px;border-top:1px solid color-mix(in srgb,currentColor 12%,transparent);');
        const customShaders = snap.state.customShaders || [];
        shWrap.appendChild(el('div', 'font-weight:600;', `自定义 GLSL 着色器（${customShaders.length}）`));
        const shName = el('input', 'padding:5px 8px;border-radius:6px;border:1px solid color-mix(in srgb,currentColor 20%,transparent);background:color-mix(in srgb,currentColor 6%,transparent);color:inherit;font-size:12px;');
        shName.placeholder = '着色器名称（支持 uniform u_time / u_resolution / u_energy / u_chorus）';
        shName.value = shaderDraftName;
        shName.addEventListener('input', () => { shaderDraftName = shName.value; });
        focusableFields.set('shaderName', shName);
        const shCode = el('textarea', 'width:100%;min-height:80px;padding:6px;border-radius:6px;border:1px solid color-mix(in srgb,currentColor 20%,transparent);background:color-mix(in srgb,currentColor 6%,transparent);color:inherit;font-family:monospace;font-size:11px;');
        shCode.value = shaderDraftCode;
        shCode.addEventListener('input', () => { shaderDraftCode = shCode.value; });
        focusableFields.set('shaderCode', shCode);
        shWrap.appendChild(shName);
        shWrap.appendChild(shCode);
        shWrap.appendChild(btn('保存并加入壁纸库', () => runAction(async () => {
            const submittedName = shName.value;
            const title = submittedName.trim();
            const fragmentSource = shCode.value.trim();
            if (!title || !fragmentSource) return;
            await controller.saveCustomShader({ title, fragmentSource });
            if (shaderDraftName === submittedName) shaderDraftName = '';
        }, '自定义着色器已保存，可在「壁纸库 → GLSL 着色器」中选用'), 'primary'));
        for (const s of customShaders) {
            const row = el('div', 'display:flex;justify-content:space-between;align-items:center;padding:5px 8px;border-radius:6px;background:color-mix(in srgb,currentColor 5%,transparent);');
            row.appendChild(el('span', '', s.title));
            const ops = el('div', 'display:flex;gap:4px;');
            ops.appendChild(btn('立即使用', () => runAction(() => controller.selectExplicit(s.id), `已切换为「${s.title}」`)));
            ops.appendChild(btn('删除', () => runAction(() => controller.deleteCustomShader(s.id), '着色器已删除'), 'danger'));
            row.appendChild(ops);
            shWrap.appendChild(row);
        }
        wrap.appendChild(shWrap);
        return wrap;
    };

    const render = () => {
        if (disposed) return;
        const activeField = [...focusableFields].find(([, field]) => field === document.activeElement);
        const position = activeField?.[1] ? [activeField[1].selectionStart, activeField[1].selectionEnd] : null;
        focusableFields.clear();
        root.innerHTML = '';
        root.appendChild(renderTabs());
        if (statusMessage) {
            root.appendChild(el('div', 'padding:5px 8px;border-radius:6px;background:rgba(99,102,241,0.2);font-size:11px;', statusMessage));
        }
        if (activeTab === 'current') root.appendChild(renderCurrentTab());
        else if (activeTab === 'library') root.appendChild(renderLibraryTab());
        else if (activeTab === 'collections') root.appendChild(renderCollectionsTab());
        else if (activeTab === 'rotation') root.appendChild(renderRotationTab());
        else root.appendChild(renderDiagnosticsTab());
        const nextField = activeField && focusableFields.get(activeField[0]);
        if (nextField) {
            nextField.focus({ preventScroll: true });
            nextField.setSelectionRange(...position);
        }
    };

    const unsub = controller.subscribe(() => render());
    render();

    return () => {
        disposed = true;
        unsub();
        styleEl.remove();
        root.remove();
    };
};
