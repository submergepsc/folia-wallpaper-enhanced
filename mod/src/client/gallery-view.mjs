import { filterWallpapers, evaluateSmartCollection } from '../shared/schema.mjs';
import { createRemoteControls, kindLabel } from './remote-controls.mjs';
import { createVideoThumbLoader } from './video-thumb.mjs';

const KIND_LABEL = {
    'we-scene': 'WE 场景',
    'we-web': 'WE 网页',
    'we-video': 'WE 视频',
    video: '本地视频',
    image: '本地图片',
    'animated-image': '本地动图',
    shader: 'GLSL 着色器',
};

const el = (tag, style = '', text = '') => {
    const node = document.createElement(tag);
    if (style) node.style.cssText = style;
    if (text) node.textContent = text;
    return node;
};

const btn = (label, onClick, variant = 'default') => {
    const style = variant === 'primary'
        ? 'padding:4px 10px;border-radius:6px;border:1px solid #4338ca;background:#4f46e5;color:#ffffff;font-size:12px;font-weight:500;cursor:pointer;white-space:nowrap;'
        : variant === 'danger'
            ? 'padding:4px 10px;border-radius:6px;border:1px solid #b91c1c;background:#dc2626;color:#ffffff;font-size:12px;font-weight:500;cursor:pointer;white-space:nowrap;'
            : 'padding:4px 9px;border-radius:6px;border:1px solid color-mix(in srgb,currentColor 18%,transparent);background:color-mix(in srgb,currentColor 8%,transparent);color:inherit;font-size:12px;cursor:pointer;white-space:nowrap;';
    const b = el('button', style, label);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
};

const INPUT_STYLE = 'padding:4px 9px;border-radius:6px;border:1px solid color-mix(in srgb,currentColor 20%,transparent);background:color-mix(in srgb,currentColor 6%,transparent);color:inherit;font-size:12px;';
const SELECT_STYLE = 'box-sizing:border-box;min-width:0;max-width:100%;padding:4px 7px;border-radius:6px;border:1px solid color-mix(in srgb,currentColor 20%,transparent);background:color-mix(in srgb,currentColor 6%,transparent);color:inherit;font-size:12px;';
const ROW_CHOICES = [4, 6, 8, 10];
const ROWS_STORAGE_KEY = 'fwe-gallery-rows';

/**
 * Full-page widescreen wallpaper gallery mounted into a Folia homeTab.
 * Supports light/dark adaptive styling, hover muted video preview, rating/binding badges,
 * and multi-select batch operations (add to collection, batch tag, batch blacklist).
 */
export const mountGalleryView = (container, controller, { storage, log }) => {
    let disposed = false;
    let query = '';
    let sourceFilter = 'all';
    let kindFilter = 'all';
    let collectionFilter = '';
    let minRating = 0;
    let onlyFavorites = false;
    let onlyBlacklisted = false;
    let batchMode = false;
    let selectedIds = new Set();
    let selectedBatchCol = '';
    let draftNewColName = '';
    let currentPage = 0;
    const GRID_MIN_COL = 210;
    const GRID_GAP = 10;
    let rowsPerPage = 6;
    let rowsChanged = false;
    let gridCols = 7;
    let resizeObserver = null;
    let statusMessage = '';
    const activePreviewVideos = new Set();
    let thumbLoader = null;
    let lastRenderSig = '';

    const styleEl = document.createElement('style');
    styleEl.textContent = `
        .fwe-gallery option { background: Canvas; color: CanvasText; }
        .fwe-gallery button:hover { filter: brightness(1.06); }
        .fwe-card { transition: transform 140ms ease, border-color 140ms ease; content-visibility: auto; contain-intrinsic-size: 210px 176px; }
        .fwe-card:hover { transform: translateY(-2px); }
    `;
    container.appendChild(styleEl);

    const root = el('div', 'display:flex;flex-direction:column;height:100%;width:100%;min-width:0;box-sizing:border-box;overflow:hidden;color:inherit;font-size:12px;');
    root.className = 'fwe-gallery';
    container.appendChild(root);

    const cleanupPreviewVideos = () => {
        if (thumbLoader) {
            thumbLoader.disconnect();
            thumbLoader = null;
        }
        for (const v of activePreviewVideos) {
            try {
                v.pause();
                v.removeAttribute('src');
                v.load();
                v.remove();
            } catch {}
        }
        activePreviewVideos.clear();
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
    const buildSig = (s) => [s.items.length, s.counts?.we, s.counts?.local, s.counts?.remote, s.counts?.deduped,
        s.remote?.revision, s.state.revision, s.state.blacklist?.length, s.currentWallpaper?.id].join('|');

    const buildBoundWallpaperSet = (bindings = []) => {
        const set = new Set();
        for (const b of bindings) {
            if (b?.enabled !== false && b?.target?.type === 'wallpaper' && b.target.id) {
                set.add(b.target.id);
            }
        }
        return set;
    };

    const render = () => {
        if (disposed) return;
        cleanupPreviewVideos();
        const snap = controller.getRuntimeState();
        const favSet = new Set(snap.state.favorites || []);
        const blacklistSet = new Set(snap.state.blacklist || []);
        const blacklistedCount = snap.items.filter((it) => blacklistSet.has(it.id)).length;
        const boundSet = buildBoundWallpaperSet(snap.state.bindings || []);
        const metaMap = snap.state.wallpaperMeta || {};

        if (resizeObserver) {
            try { resizeObserver.disconnect(); } catch {}
            resizeObserver = null;
        }
        root.innerHTML = '';

        // Fixed compact top bar
        const topSticky = el('div', 'flex-shrink:0;display:flex;flex-direction:column;gap:6px;box-sizing:border-box;width:100%;min-width:0;padding:8px 32px 8px 18px;border-bottom:1px solid color-mix(in srgb,currentColor 10%,transparent);');

        // Row 1: inline title + stats + compact action buttons
        const header = el('div', 'display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;');
        const titleBox = el('div', 'display:flex;align-items:baseline;flex-wrap:wrap;gap:8px;');
        titleBox.appendChild(el('span', 'font-size:15px;font-weight:700;', '壁纸画廊'));
        const dedupeHint = snap.counts.deduped > 0 ? ` · 去重 ${snap.counts.deduped}` : '';
        titleBox.appendChild(el('span', 'font-size:11px;opacity:0.68;', `共 ${snap.items.length} 项（WE ${snap.counts.we || 0} · 本地 ${snap.counts.local || 0} · 云端 ${snap.counts.remote || 0} · 着色器 ${snap.counts.shader || 0}${dedupeHint}）`));
        header.appendChild(titleBox);

        const formatImportSummary = (prefix, r) => {
            const parts = [`新增 ${r.added || 0}`];
            if (r.replaced > 0) parts.push(`替换 ${r.replaced}`);
            if (r.skippedConflicts > 0) parts.push(`跳过同名 ${r.skippedConflicts}`);
            if (r.duplicates > 0) parts.push(`重复 ${r.duplicates}`);
            return `${prefix}：${parts.join('，')}`;
        };

        const topActions = el('div', 'display:flex;gap:5px;flex-wrap:wrap;min-width:0;max-width:100%;');
        topActions.appendChild(btn('导入图片/视频', () => runAction(async () => {
            const r = await controller.pickLocal({ folder: false });
            if (!r?.canceled) statusMessage = formatImportSummary('导入完成', r);
        }), 'primary'));
        topActions.appendChild(btn('导入文件夹', () => runAction(async () => {
            const r = await controller.pickLocal({ folder: true });
            if (!r?.canceled) statusMessage = formatImportSummary('文件夹导入', r);
        })));
        topActions.appendChild(btn('监听文件夹', () => runAction(async () => {
            const r = await controller.pickLocal({ folder: true, watch: true });
            if (!r?.canceled) statusMessage = formatImportSummary('已导入并监听', r);
        })));
        const hiddenCount = Array.isArray(snap.state.hiddenIds) ? snap.state.hiddenIds.length : 0;
        const includeWe = snap.state.includeWe !== false;
        topActions.appendChild(btn(includeWe ? 'WE库: 开' : 'WE库: 关', () => runAction(async () => {
            await controller.setIncludeWe(!includeWe);
            statusMessage = !includeWe ? '已开启 Wallpaper Engine 壁纸库' : '已关闭 Wallpaper Engine 壁纸库';
        }), includeWe ? 'default' : 'primary'));
        controls.actions(topActions, snap);
        if (hiddenCount > 0) {
            topActions.appendChild(btn(`恢复隐藏 (${hiddenCount})`, () => runAction(async () => {
                const r = await controller.clearHiddenWallpapers();
                statusMessage = `已恢复 ${r?.restored || hiddenCount} 项被隐藏的壁纸`;
            }), 'primary'));
        }
        topActions.appendChild(btn('重新扫描', () => runAction(() => controller.refreshLibrary(true), '壁纸库已刷新')));
        topActions.appendChild(btn('清理失效', () => runAction(async () => {
            const r = await controller.pruneMissingLocal();
            statusMessage = r?.removedMissing > 0
                ? `已清理 ${r.removedMissing} 条失效引用${r.removedOrphans ? `及 ${r.removedOrphans} 条关联记录` : ''}`
                : '没有失效的本地引用';
        })));
        header.appendChild(topActions);
        topSticky.appendChild(header);
        controls.importForm(topSticky);

        // Row 2: compact filter bar + inline top pagination
        const filterBar = el('div', 'display:flex;gap:6px;flex-wrap:wrap;align-items:center;padding:5px 8px;border-radius:8px;background:color-mix(in srgb,currentColor 4.5%,transparent);border:1px solid color-mix(in srgb,currentColor 11%,transparent);');
        const search = el('input', `${INPUT_STYLE}flex:1;min-width:150px;`);
        search.placeholder = '搜索壁纸标题、标签或 Workshop ID…';
        search.value = query;
        search.addEventListener('input', () => {
            query = search.value;
            currentPage = 0;
            drawGrid();
        });
        filterBar.appendChild(search);

        const mkSelect = (opts, val, onChange) => {
            const s = el('select', SELECT_STYLE);
            for (const [v, t] of opts) {
                const o = document.createElement('option');
                o.value = v; o.textContent = t;
                if (String(val) === String(v)) o.selected = true;
                s.appendChild(o);
            }
            s.addEventListener('change', () => { onChange(s.value); currentPage = 0; drawGrid(); });
            return s;
        };

        // Build collection filter options (manual + smart collections)
        const manualCols = snap.state.collections || [];
        const smartCols = snap.state.smartCollections || [];
        const itemIdSet = new Set(snap.items.map((it) => it.id));
        const colOptions = [['', '全部合集']];
        for (const c of manualCols) {
            const visibleCnt = (c.wallpaperIds || []).filter((id) => itemIdSet.has(id) && (onlyBlacklisted ? blacklistSet.has(id) : !blacklistSet.has(id))).length;
            colOptions.push([`col:${c.id}`, `📁 ${c.name} (${visibleCnt})`]);
        }
        for (const sc of smartCols) {
            const cnt = evaluateSmartCollection(sc, snap.items, {
                favorites: snap.state.favorites,
                blacklist: snap.state.blacklist,
                wallpaperMeta: metaMap,
            }).length;
            colOptions.push([`smart:${sc.id}`, `✦ ${sc.name} (${cnt})`]);
        }
        if (collectionFilter && !colOptions.some(([v]) => v === collectionFilter)) {
            collectionFilter = '';
        }

        filterBar.appendChild(mkSelect(colOptions, collectionFilter, (v) => { collectionFilter = v; selectedIds.clear(); }));
        filterBar.appendChild(mkSelect([['all', '全部来源'], ['we', 'Wallpaper Engine'], ['local', '本地文件'], ['remote', '云端壁纸'], ['shader', 'GLSL 着色器']], sourceFilter, (v) => { sourceFilter = v; }));
        filterBar.appendChild(mkSelect([['all', '全部类型'], ['image', '图片/动图'], ['video', '视频'], ['we-scene', 'WE 场景'], ['we-web', 'WE 网页'], ['shader', 'GLSL 着色器']], kindFilter, (v) => { kindFilter = v; }));
        filterBar.appendChild(mkSelect([['0', '全部星级'], ['3', '★3 以上'], ['4', '★4 以上'], ['5', '仅 ★5']], String(minRating), (v) => { minRating = Number(v) || 0; }));
        filterBar.appendChild(btn(onlyFavorites ? '★ 仅收藏' : '☆ 全部', () => { onlyFavorites = !onlyFavorites; currentPage = 0; render(); }, onlyFavorites ? 'primary' : 'default'));
        filterBar.appendChild(btn(
            onlyBlacklisted ? `返回正常 (${blacklistedCount})` : `已拉黑 (${blacklistedCount})`,
            () => {
                onlyBlacklisted = !onlyBlacklisted;
                selectedIds.clear();
                currentPage = 0;
                render();
            },
            onlyBlacklisted ? 'danger' : 'default',
        ));
        filterBar.appendChild(btn(batchMode ? '退出多选' : '多选', () => {
            batchMode = !batchMode;
            if (!batchMode) selectedIds.clear();
            render();
        }, batchMode ? 'primary' : 'default'));

        const pagerBar = el('div', 'display:none;align-items:center;gap:5px;margin-left:auto;padding-left:6px;border-left:1px solid color-mix(in srgb,currentColor 14%,transparent);');
        filterBar.appendChild(pagerBar);
        topSticky.appendChild(filterBar);

        if (statusMessage) {
            topSticky.appendChild(el('div', 'padding:4px 10px;border-radius:6px;background:color-mix(in srgb,#4f46e5 16%,transparent);border:1px solid color-mix(in srgb,#4f46e5 35%,transparent);font-size:11px;', statusMessage));
        }

        // Batch bar (fixed inside topSticky when active)
        const batchBar = el('div', 'display:none;gap:6px;flex-wrap:wrap;align-items:center;padding:5px 8px;border-radius:7px;background:color-mix(in srgb,#4f46e5 14%,transparent);border:1px solid color-mix(in srgb,#4f46e5 32%,transparent);');
        topSticky.appendChild(batchBar);
        root.appendChild(topSticky);

        // Scrollable card area with bottom padding so Folia's floating player never covers the last row
        const scrollArea = el('div', 'flex:1;min-height:0;overflow:auto;padding:10px 18px 84px;box-sizing:border-box;');
        const gridWrap = el('div', `display:grid;grid-template-columns:repeat(auto-fill,minmax(${GRID_MIN_COL}px,1fr));gap:${GRID_GAP}px;`);
        scrollArea.appendChild(gridWrap);
        root.appendChild(scrollArea);

        const measureCols = () => {
            const w = gridWrap.clientWidth || 0;
            if (w <= 0) return gridCols;
            return Math.max(1, Math.floor((w + GRID_GAP) / (GRID_MIN_COL + GRID_GAP)));
        };

        const getFiltered = () => {
            let pool = snap.items;
            if (collectionFilter.startsWith('col:')) {
                const colId = collectionFilter.slice(4);
                const col = manualCols.find((c) => c.id === colId);
                const idSet = new Set(col?.wallpaperIds || []);
                pool = pool.filter((it) => idSet.has(it.id));
            } else if (collectionFilter.startsWith('smart:')) {
                const scId = collectionFilter.slice(6);
                const sc = smartCols.find((s) => s.id === scId);
                pool = sc ? evaluateSmartCollection(sc, snap.items, {
                    favorites: snap.state.favorites,
                    blacklist: onlyBlacklisted ? [] : snap.state.blacklist,
                    wallpaperMeta: metaMap,
                }) : [];
            }
            const base = filterWallpapers(pool, {
                query, source: sourceFilter, kind: kindFilter,
                favorites: onlyFavorites ? snap.state.favorites : null,
                excludeBlacklist: onlyBlacklisted ? [] : snap.state.blacklist,
                wallpaperMeta: metaMap,
            });
            const scoped = onlyBlacklisted ? base.filter((it) => blacklistSet.has(it.id)) : base;
            if (minRating <= 0) return scoped;
            return scoped.filter((it) => (Number(metaMap[it.id]?.rating) || 0) >= minRating);
        };

        const drawBatchBar = (filtered) => {
            batchBar.innerHTML = '';
            if (!batchMode) {
                batchBar.style.display = 'none';
                return;
            }
            batchBar.style.display = 'flex';
            batchBar.appendChild(el('span', 'font-weight:600;', `已选 ${selectedIds.size} / ${filtered.length} 项`));
            batchBar.appendChild(btn('全选当前', () => {
                selectedIds.clear();
                for (const it of filtered) selectedIds.add(it.id);
                drawGrid();
            }));
            batchBar.appendChild(btn('清空选择', () => {
                selectedIds.clear();
                drawGrid();
            }));

            if (selectedIds.size > 0) {
                const cols = snap.state.collections || [];
                const colSel = el('select', SELECT_STYLE);
                for (const c of cols) {
                    const o = document.createElement('option');
                    o.value = c.id; o.textContent = c.name;
                    colSel.appendChild(o);
                }
                const newOpt = document.createElement('option');
                newOpt.value = '__new__';
                newOpt.textContent = '+ 新建合集…';
                colSel.appendChild(newOpt);

                const validIds = new Set(cols.map((c) => c.id));
                if (selectedBatchCol !== '__new__' && !validIds.has(selectedBatchCol)) {
                    selectedBatchCol = cols.length > 0 ? cols[0].id : '__new__';
                }
                colSel.value = selectedBatchCol;
                batchBar.appendChild(colSel);

                const newColInp = el('input', `${INPUT_STYLE}width:120px;display:${selectedBatchCol === '__new__' ? 'inline-block' : 'none'};`);
                newColInp.placeholder = '输入新合集名称';
                newColInp.value = draftNewColName;
                newColInp.addEventListener('input', () => { draftNewColName = newColInp.value; });
                batchBar.appendChild(newColInp);

                const doJoinOrCreate = () => runAction(async () => {
                    const ids = [...selectedIds];
                    if (colSel.value === '__new__') {
                        const name = newColInp.value.trim();
                        if (!name) {
                            newColInp.focus();
                            throw new Error('请先输入新合集名称');
                        }
                        const created = await controller.saveCollection({ name, wallpaperIds: ids });
                        draftNewColName = '';
                        selectedBatchCol = created?.id || '';
                        selectedIds.clear();
                        statusMessage = `已新建合集「${name}」并加入 ${ids.length} 项`;
                    } else {
                        await controller.addToCollection(colSel.value, ids);
                        selectedIds.clear();
                        statusMessage = `已将 ${ids.length} 项加入合集`;
                    }
                });

                const joinBtn = btn(selectedBatchCol === '__new__' ? '新建并加入' : '加入所选合集', doJoinOrCreate, 'primary');
                colSel.addEventListener('change', () => {
                    selectedBatchCol = colSel.value;
                    const isNew = selectedBatchCol === '__new__';
                    newColInp.style.display = isNew ? 'inline-block' : 'none';
                    joinBtn.textContent = isNew ? '新建并加入' : '加入所选合集';
                    if (isNew) newColInp.focus();
                });
                newColInp.addEventListener('keydown', (ev) => {
                    if (ev.key === 'Enter') { ev.preventDefault(); void doJoinOrCreate(); }
                });
                batchBar.appendChild(joinBtn);
                if (collectionFilter.startsWith('col:')) {
                    const activeColId = collectionFilter.slice(4);
                    batchBar.appendChild(btn('从当前合集移出', () => runAction(async () => {
                        const ids = [...selectedIds];
                        const r = await controller.removeFromCollectionBatch(activeColId, ids);
                        selectedIds.clear();
                        statusMessage = `已从当前合集移出 ${r?.removed || ids.length} 项`;
                    })));
                }
                const tagInp = el('input', `${INPUT_STYLE}width:120px;`);
                tagInp.placeholder = '批量标签';
                batchBar.appendChild(tagInp);
                batchBar.appendChild(btn('批量打标签', () => runAction(async () => {
                    const tags = tagInp.value.split(/[,，\s]+/).map((t) => t.trim()).filter(Boolean);
                    if (!tags.length) return;
                    const ids = [...selectedIds];
                    await controller.setWallpaperMetaBatch(ids, { addTags: tags });
                    statusMessage = `已为 ${ids.length} 项添加标签`;
                })));
                if (onlyBlacklisted) {
                    batchBar.appendChild(btn('批量移出黑名单', () => runAction(async () => {
                        const ids = [...selectedIds];
                        const r = await controller.removeBlacklistBatch(ids);
                        selectedIds.clear();
                        statusMessage = `已将 ${r?.removed || ids.length} 项移出黑名单`;
                    }), 'primary'));
                } else {
                    batchBar.appendChild(btn('批量拉黑', () => runAction(async () => {
                        const ids = [...selectedIds];
                        await controller.addBlacklistBatch(ids);
                        selectedIds.clear();
                        statusMessage = `已拉黑 ${ids.length} 项壁纸`;
                    }), 'danger'));
                }
                batchBar.appendChild(btn('从 Folia 删除所选', () => runAction(async () => {
                    const ids = [...selectedIds];
                    const r = await controller.removeWallpapersBatch(ids);
                    selectedIds.clear();
                    const parts = [];
                    if (r.removedLocal > 0) parts.push(`移除本地引用 ${r.removedLocal} 项`);
                    if (r.hiddenWe > 0) parts.push(`隐藏 WE/云端/内置壁纸 ${r.hiddenWe} 项`);
                    if (r.deletedShaders > 0) parts.push(`删除自定义着色器 ${r.deletedShaders} 项`);
                    statusMessage = parts.length
                        ? `${parts.join('，')}（保留本地及云端原文件）`
                        : '所选壁纸已处理';
                }), 'danger'));
            }
        };

        const drawGrid = () => {
            cleanupPreviewVideos();
            gridWrap.innerHTML = '';
            pagerBar.innerHTML = '';
            const filtered = getFiltered();
            if (selectedIds.size) {
                const filteredIds = new Set(filtered.map((item) => item.id));
                for (const id of selectedIds) {
                    if (!filteredIds.has(id)) selectedIds.delete(id);
                }
            }
            drawBatchBar(filtered);

            if (!filtered.length) {
                pagerBar.style.display = 'none';
                const emptyBox = el('div', 'grid-column:1/-1;padding:32px;text-align:center;display:flex;flex-direction:column;align-items:center;gap:10px;');
                emptyBox.appendChild(el('div', 'opacity:0.65;', hiddenCount > 0
                    ? `当前筛选条件下没有匹配的壁纸（另有 ${hiddenCount} 项 WE/云端/内置壁纸被隐藏）`
                    : '当前筛选条件下没有匹配的壁纸'));
                if (hiddenCount > 0) {
                    emptyBox.appendChild(btn(`恢复全部隐藏壁纸 (${hiddenCount})`, () => runAction(async () => {
                        const r = await controller.clearHiddenWallpapers();
                        statusMessage = `已恢复 ${r?.restored || hiddenCount} 项被隐藏的壁纸`;
                    }), 'primary'));
                }
                gridWrap.appendChild(emptyBox);
                return;
            }

            gridCols = measureCols();
            const pageSize = Math.max(1, rowsPerPage * gridCols);
            const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
            if (currentPage >= totalPages) currentPage = totalPages - 1;
            if (currentPage < 0) currentPage = 0;
            const pageItems = filtered.slice(currentPage * pageSize, (currentPage + 1) * pageSize);

            thumbLoader = createVideoThumbLoader(scrollArea);

            for (const item of pageItems) {
                const isCurrent = snap.currentWallpaper?.id === item.id;
                let isSelected = selectedIds.has(item.id);
                const meta = metaMap[item.id];
                const rating = Number(meta?.rating) || 0;
                const isBound = boundSet.has(item.id);
                const isVideo = item.kind === 'video' || item.kind === 'we-video';

                const borderFor = (sel) => (sel ? '2px solid #4f46e5'
                    : isCurrent ? '2px solid #6366f1'
                        : '1px solid color-mix(in srgb,currentColor 12%,transparent)');
                const card = el('div', `display:flex;flex-direction:column;gap:6px;padding:8px;border-radius:10px;border:${borderFor(isSelected)};background:color-mix(in srgb,currentColor 4.5%,transparent);cursor:pointer;`);
                card.className = 'fwe-card';

                const thumb = el('div', 'position:relative;height:118px;border-radius:7px;overflow:hidden;background:color-mix(in srgb,currentColor 9%,transparent);display:flex;align-items:center;justify-content:center;');
                if (item.previewUrl) {
                    const img = el('img', 'width:100%;height:100%;object-fit:cover;display:block;');
                    img.loading = 'lazy';
                    img.decoding = 'async';
                    img.src = item.previewUrl;
                    thumb.appendChild(img);
                } else {
                    const placeholder = el('span', 'opacity:0.65;font-size:12px;font-weight:500;', kindLabel(item, KIND_LABEL));
                    thumb.appendChild(placeholder);
                    if (isVideo && item.origin !== 'remote' && item.fileUrl) {
                        thumbLoader.attach(thumb, item.fileUrl, placeholder);
                    }
                }

                // Top-left kind badge
                thumb.appendChild(el('span', 'position:absolute;top:6px;left:6px;z-index:2;padding:2px 6px;border-radius:5px;background:rgba(15,23,42,0.72);color:#fff;font-size:10px;font-weight:500;', kindLabel(item, KIND_LABEL)));

                // Top-right badges (rating / bound / selected)
                const rightBadges = el('div', 'position:absolute;top:6px;right:6px;z-index:2;display:flex;gap:4px;align-items:center;');
                if (rating > 0) {
                    rightBadges.appendChild(el('span', 'padding:2px 5px;border-radius:5px;background:rgba(15,23,42,0.78);color:#fbbf24;font-size:10px;font-weight:600;', `★${rating}`));
                }
                if (isBound) {
                    rightBadges.appendChild(el('span', 'padding:2px 5px;border-radius:5px;background:rgba(79,70,229,0.88);color:#fff;font-size:10px;font-weight:500;', '♪ 已绑定'));
                }
                let checkBadge = null;
                if (batchMode) {
                    checkBadge = el('span', `width:18px;height:18px;border-radius:5px;display:inline-flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;background:${isSelected ? '#4f46e5' : 'rgba(15,23,42,0.65)'};color:#fff;border:1px solid rgba(255,255,255,0.4);`, isSelected ? '✓' : '');
                    rightBadges.appendChild(checkBadge);
                }
                thumb.appendChild(rightBadges);

                // Never start the original R2 video just to preview a card.
                if (isVideo && (item.origin === 'remote' ? item.hoverPreviewUrl : item.fileUrl)) {
                    let hoverTimer = null;
                    let previewVideo = null;
                    const stopPreview = () => {
                        if (hoverTimer) { clearTimeout(hoverTimer); hoverTimer = null; }
                        if (previewVideo) {
                            activePreviewVideos.delete(previewVideo);
                            try {
                                previewVideo.pause();
                                previewVideo.removeAttribute('src');
                                previewVideo.load();
                                previewVideo.remove();
                            } catch {}
                            previewVideo = null;
                        }
                    };
                    thumb.addEventListener('mouseenter', () => {
                        if (hoverTimer || previewVideo) return;
                        hoverTimer = setTimeout(() => {
                            hoverTimer = null;
                            if (disposed) return;
                            const v = document.createElement('video');
                            v.src = item.hoverPreviewUrl || item.fileUrl;
                            v.muted = true;
                            v.defaultMuted = true;
                            v.volume = 0;
                            v.loop = true;
                            v.playsInline = true;
                            v.style.cssText = 'position:absolute;inset:0;z-index:1;width:100%;height:100%;object-fit:cover;';
                            thumb.appendChild(v);
                            activePreviewVideos.add(v);
                            previewVideo = v;
                            Promise.resolve(v.play()).catch(() => {});
                        }, 220);
                    });
                    thumb.addEventListener('mouseleave', stopPreview);
                }

                card.appendChild(thumb);
                card.appendChild(el('div', 'font-size:12px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;', item.title));

                const footer = el('div', 'display:flex;justify-content:space-between;align-items:center;gap:4px;');
                const tagHint = (meta?.customTags?.length ? meta.customTags : item.tags || []).slice(0, 2).join(' · ');
                footer.appendChild(el('span', 'font-size:10px;opacity:0.65;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;', tagHint || (isCurrent ? '当前播放中' : item.origin.toUpperCase())));

                const ops = el('div', 'display:flex;gap:4px;flex-shrink:0;');
                if (collectionFilter.startsWith('col:')) {
                    const activeColId = collectionFilter.slice(4);
                    const rmColB = btn('移出', (ev) => {
                        ev.stopPropagation();
                        void runAction(() => controller.removeFromCollectionBatch(activeColId, [item.id]), `已从合集移出「${item.title}」`);
                    });
                    rmColB.style.padding = '2px 6px';
                    ops.appendChild(rmColB);
                }
                if (onlyBlacklisted) {
                    const restoreB = btn('恢复', (ev) => {
                        ev.stopPropagation();
                        void runAction(() => controller.toggleBlacklist(item.id), `已将「${item.title}」移出黑名单`);
                    }, 'primary');
                    restoreB.style.padding = '2px 6px';
                    ops.appendChild(restoreB);
                }
                const favB = btn(favSet.has(item.id) ? '★' : '☆', (ev) => {
                    ev.stopPropagation();
                    void runAction(() => controller.toggleFavorite(item.id));
                });
                favB.style.padding = '2px 6px';
                if (favSet.has(item.id)) favB.style.color = '#fbbf24';
                ops.appendChild(favB);
                if (item.origin === 'local') {
                    const delB = btn('×', (ev) => {
                        ev.stopPropagation();
                        void runAction(() => controller.removeLocal(item.id), '已移除本地引用');
                    }, 'danger');
                    delB.style.padding = '2px 6px';
                    ops.appendChild(delB);
                }
                footer.appendChild(ops);
                card.appendChild(footer);

                card.addEventListener('click', () => {
                    if (batchMode) {
                        if (selectedIds.has(item.id)) selectedIds.delete(item.id);
                        else selectedIds.add(item.id);
                        isSelected = selectedIds.has(item.id);
                        card.style.border = borderFor(isSelected);
                        if (checkBadge) {
                            checkBadge.textContent = isSelected ? '✓' : '';
                            checkBadge.style.background = isSelected ? '#4f46e5' : 'rgba(15,23,42,0.65)';
                        }
                        drawBatchBar(filtered);
                        return;
                    }
                    void runAction(() => controller.selectExplicit(item.id), `已切换为「${item.title}」`);
                });
                gridWrap.appendChild(card);
            }

            pagerBar.style.display = 'flex';
            const rowsSel = el('select', SELECT_STYLE);
            rowsSel.title = '按当前列数自动对齐整行，保证每页都是完整矩阵';
            for (const r of ROW_CHOICES) {
                const o = document.createElement('option');
                o.value = String(r);
                o.textContent = `${r * gridCols}张/页 (${r}行)`;
                if (r === rowsPerPage) o.selected = true;
                rowsSel.appendChild(o);
            }
            rowsSel.addEventListener('change', async () => {
                const nextRows = Number(rowsSel.value);
                if (!ROW_CHOICES.includes(nextRows)) return;
                rowsChanged = true;
                rowsPerPage = nextRows;
                currentPage = 0;
                scrollArea.scrollTop = 0;
                drawGrid();
                try {
                    await storage.set(ROWS_STORAGE_KEY, nextRows);
                } catch (error) {
                    log.warn('Could not save gallery rows per page', error?.message || String(error));
                }
            });
            pagerBar.appendChild(rowsSel);

            if (totalPages > 1) {
                const prevBtn = btn('‹ 上一页', () => {
                    if (currentPage > 0) {
                        currentPage -= 1;
                        scrollArea.scrollTop = 0;
                        drawGrid();
                    }
                });
                prevBtn.disabled = currentPage === 0;
                const nextBtn = btn('下一页 ›', () => {
                    if (currentPage + 1 < totalPages) {
                        currentPage += 1;
                        scrollArea.scrollTop = 0;
                        drawGrid();
                    }
                });
                nextBtn.disabled = currentPage + 1 >= totalPages;
                pagerBar.appendChild(prevBtn);
                pagerBar.appendChild(el('span', 'font-size:11px;opacity:0.85;white-space:nowrap;', `${currentPage + 1} / ${totalPages} 页`));
                pagerBar.appendChild(nextBtn);
            }
        };

        lastRenderSig = buildSig(snap);
        drawGrid();

        if (typeof ResizeObserver === 'function') {
            let resizeTimer = null;
            resizeObserver = new ResizeObserver(() => {
                if (disposed) return;
                const nextCols = measureCols();
                if (nextCols !== gridCols) {
                    if (resizeTimer) clearTimeout(resizeTimer);
                    resizeTimer = setTimeout(() => {
                        resizeTimer = null;
                        if (disposed) return;
                        const latest = measureCols();
                        if (latest !== gridCols) {
                            gridCols = latest;
                            drawGrid();
                        }
                    }, 120);
                }
            });
            resizeObserver.observe(gridWrap);
        }
    };

    const unsub = controller.subscribe(() => {
        if (disposed) return;
        const snap = controller.getRuntimeState();
        const sig = buildSig(snap);
        if (sig !== lastRenderSig) render();
    });
    render();
    void storage.get(ROWS_STORAGE_KEY).then((saved) => {
        if (disposed || rowsChanged || !ROW_CHOICES.includes(saved) || saved === rowsPerPage) return;
        rowsPerPage = saved;
        render();
    }).catch((error) => {
        log.warn('Could not restore gallery rows per page', error?.message || String(error));
    });

    return () => {
        disposed = true;
        if (resizeObserver) {
            try { resizeObserver.disconnect(); } catch {}
            resizeObserver = null;
        }
        cleanupPreviewVideos();
        unsub();
        root.innerHTML = '';
        styleEl.remove();
        root.remove();
    };
};
