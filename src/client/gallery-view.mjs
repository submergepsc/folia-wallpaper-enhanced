import { filterWallpapers } from '../shared/schema.mjs';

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
        ? 'padding:6px 12px;border-radius:7px;border:1px solid #4338ca;background:#4f46e5;color:#ffffff;font-size:12px;font-weight:500;cursor:pointer;'
        : variant === 'danger'
            ? 'padding:6px 12px;border-radius:7px;border:1px solid #b91c1c;background:#dc2626;color:#ffffff;font-size:12px;font-weight:500;cursor:pointer;'
            : 'padding:6px 12px;border-radius:7px;border:1px solid color-mix(in srgb,currentColor 18%,transparent);background:color-mix(in srgb,currentColor 8%,transparent);color:inherit;font-size:12px;cursor:pointer;';
    const b = el('button', style, label);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
};

const INPUT_STYLE = 'padding:6px 10px;border-radius:7px;border:1px solid color-mix(in srgb,currentColor 20%,transparent);background:color-mix(in srgb,currentColor 6%,transparent);color:inherit;font-size:12px;';
const SELECT_STYLE = 'padding:5px 8px;border-radius:7px;border:1px solid color-mix(in srgb,currentColor 20%,transparent);background:color-mix(in srgb,currentColor 6%,transparent);color:inherit;font-size:12px;';

/**
 * Full-page widescreen wallpaper gallery mounted into a Folia homeTab.
 * Supports light/dark adaptive styling, hover muted video preview, rating/binding badges,
 * and multi-select batch operations (add to collection, batch tag, batch blacklist).
 */
export const mountGalleryView = (container, controller) => {
    let disposed = false;
    let query = '';
    let sourceFilter = 'all';
    let kindFilter = 'all';
    let minRating = 0;
    let onlyFavorites = false;
    let batchMode = false;
    let selectedIds = new Set();
    let statusMessage = '';
    const activePreviewVideos = new Set();

    const styleEl = document.createElement('style');
    styleEl.textContent = `
        .fwe-gallery option { background: Canvas; color: CanvasText; }
        .fwe-gallery button:hover { filter: brightness(1.06); }
        .fwe-card { transition: transform 140ms ease, border-color 140ms ease; }
        .fwe-card:hover { transform: translateY(-2px); }
    `;
    container.appendChild(styleEl);

    const root = el('div', 'display:flex;flex-direction:column;gap:14px;padding:18px 22px;height:100%;box-sizing:border-box;overflow:auto;color:inherit;font-size:13px;');
    root.className = 'fwe-gallery';
    container.appendChild(root);

    const cleanupPreviewVideos = () => {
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
        const boundSet = buildBoundWallpaperSet(snap.state.bindings || []);
        const metaMap = snap.state.wallpaperMeta || {};

        root.innerHTML = '';

        // Header
        const header = el('div', 'display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;');
        const titleBox = el('div', 'display:flex;flex-direction:column;gap:2px;');
        titleBox.appendChild(el('div', 'font-size:18px;font-weight:700;', '壁纸画廊'));
        titleBox.appendChild(el('div', 'font-size:12px;opacity:0.68;', `共 ${snap.items.length} 项（WE ${snap.counts.we || 0} · 本地 ${snap.counts.local || 0} · 着色器 ${snap.counts.shader || 0}）`));
        header.appendChild(titleBox);

        const topActions = el('div', 'display:flex;gap:6px;flex-wrap:wrap;');
        topActions.appendChild(btn('批量导入图片/视频', () => runAction(async () => {
            const r = await controller.pickLocal({ folder: false });
            if (!r?.canceled) statusMessage = `导入完成：新增 ${r.added}，重复 ${r.duplicates}`;
        }), 'primary'));
        topActions.appendChild(btn('导入文件夹', () => runAction(async () => {
            const r = await controller.pickLocal({ folder: true });
            if (!r?.canceled) statusMessage = `文件夹导入：新增 ${r.added}，重复 ${r.duplicates}`;
        })));
        topActions.appendChild(btn('导入并监听文件夹', () => runAction(async () => {
            const r = await controller.pickLocal({ folder: true, watch: true });
            if (!r?.canceled) statusMessage = `已导入并监听：新增 ${r.added}`;
        })));
        topActions.appendChild(btn('重新扫描', () => runAction(() => controller.refreshLibrary(true), '壁纸库已刷新')));
        topActions.appendChild(btn('清理失效引用', () => runAction(async () => {
            const r = await controller.pruneMissingLocal();
            statusMessage = r?.removed > 0 ? `已清理 ${r.removed} 条失效引用` : '没有失效的本地引用';
        })));
        header.appendChild(topActions);
        root.appendChild(header);

        if (statusMessage) {
            root.appendChild(el('div', 'padding:7px 12px;border-radius:8px;background:color-mix(in srgb,#4f46e5 16%,transparent);border:1px solid color-mix(in srgb,#4f46e5 35%,transparent);font-size:12px;', statusMessage));
        }

        // Filter bar
        const filterBar = el('div', 'display:flex;gap:8px;flex-wrap:wrap;align-items:center;padding:10px 12px;border-radius:10px;background:color-mix(in srgb,currentColor 4.5%,transparent);border:1px solid color-mix(in srgb,currentColor 11%,transparent);');
        const search = el('input', `${INPUT_STYLE}flex:1;min-width:180px;`);
        search.placeholder = '搜索壁纸标题、标签或 Workshop ID…';
        search.value = query;
        search.addEventListener('input', () => {
            query = search.value;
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
            s.addEventListener('change', () => { onChange(s.value); drawGrid(); });
            return s;
        };

        filterBar.appendChild(mkSelect([['all', '全部来源'], ['we', 'Wallpaper Engine'], ['local', '本地文件'], ['shader', 'GLSL 着色器']], sourceFilter, (v) => { sourceFilter = v; }));
        filterBar.appendChild(mkSelect([['all', '全部类型'], ['image', '图片/动图'], ['video', '视频'], ['we-scene', 'WE 场景'], ['we-web', 'WE 网页'], ['shader', 'GLSL 着色器']], kindFilter, (v) => { kindFilter = v; }));
        filterBar.appendChild(mkSelect([['0', '全部星级'], ['3', '★3 以上'], ['4', '★4 以上'], ['5', '仅 ★5']], String(minRating), (v) => { minRating = Number(v) || 0; }));
        filterBar.appendChild(btn(onlyFavorites ? '★ 仅看收藏' : '☆ 全部', () => { onlyFavorites = !onlyFavorites; render(); }, onlyFavorites ? 'primary' : 'default'));
        filterBar.appendChild(btn(batchMode ? '退出多选' : '多选批量操作', () => {
            batchMode = !batchMode;
            if (!batchMode) selectedIds.clear();
            render();
        }, batchMode ? 'primary' : 'default'));
        root.appendChild(filterBar);

        // Batch bar
        const batchBar = el('div', 'display:none;gap:8px;flex-wrap:wrap;align-items:center;padding:8px 12px;border-radius:8px;background:color-mix(in srgb,#4f46e5 14%,transparent);border:1px solid color-mix(in srgb,#4f46e5 32%,transparent);');
        root.appendChild(batchBar);

        const gridWrap = el('div', 'display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:12px;');
        root.appendChild(gridWrap);

        const getFiltered = () => {
            const base = filterWallpapers(snap.items, {
                query, source: sourceFilter, kind: kindFilter,
                favorites: onlyFavorites ? snap.state.favorites : null,
                excludeBlacklist: snap.state.blacklist,
            });
            if (minRating <= 0) return base;
            return base.filter((it) => (Number(metaMap[it.id]?.rating) || 0) >= minRating);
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
                for (const it of filtered.slice(0, 200)) selectedIds.add(it.id);
                drawGrid();
            }));
            batchBar.appendChild(btn('清空选择', () => {
                selectedIds.clear();
                drawGrid();
            }));

            if (selectedIds.size > 0) {
                const cols = snap.state.collections || [];
                if (cols.length > 0) {
                    const colSel = el('select', SELECT_STYLE);
                    for (const c of cols) {
                        const o = document.createElement('option');
                        o.value = c.id; o.textContent = c.name;
                        colSel.appendChild(o);
                    }
                    batchBar.appendChild(colSel);
                    batchBar.appendChild(btn('加入所选合集', () => runAction(async () => {
                        await controller.addToCollection(colSel.value, [...selectedIds]);
                        const count = selectedIds.size;
                        selectedIds.clear();
                        statusMessage = `已将 ${count} 项加入合集`;
                    }), 'primary'));
                }
                const tagInp = el('input', `${INPUT_STYLE}width:120px;`);
                tagInp.placeholder = '批量标签';
                batchBar.appendChild(tagInp);
                batchBar.appendChild(btn('批量打标签', () => runAction(async () => {
                    const tags = tagInp.value.split(/[,，\s]+/).map((t) => t.trim()).filter(Boolean);
                    if (!tags.length) return;
                    const ids = [...selectedIds];
                    for (const id of ids) {
                        const prev = metaMap[id]?.customTags || [];
                        await controller.setWallpaperMeta(id, { customTags: [...new Set([...prev, ...tags])] });
                    }
                    statusMessage = `已为 ${ids.length} 项添加标签`;
                })));
                batchBar.appendChild(btn('批量拉黑', () => runAction(async () => {
                    const ids = [...selectedIds];
                    for (const id of ids) await controller.toggleBlacklist(id);
                    selectedIds.clear();
                    statusMessage = `已拉黑 ${ids.length} 项壁纸`;
                }), 'danger'));
            }
        };

        const drawGrid = () => {
            cleanupPreviewVideos();
            gridWrap.innerHTML = '';
            const filtered = getFiltered();
            drawBatchBar(filtered);

            if (!filtered.length) {
                gridWrap.appendChild(el('div', 'grid-column:1/-1;padding:32px;text-align:center;opacity:0.65;', '当前筛选条件下没有匹配的壁纸'));
                return;
            }

            for (const item of filtered.slice(0, 180)) {
                const isCurrent = snap.currentWallpaper?.id === item.id;
                const isSelected = selectedIds.has(item.id);
                const meta = metaMap[item.id];
                const rating = Number(meta?.rating) || 0;
                const isBound = boundSet.has(item.id);
                const isVideo = item.kind === 'video' || item.kind === 'we-video';

                const border = isSelected ? '2px solid #4f46e5'
                    : isCurrent ? '2px solid #6366f1'
                        : '1px solid color-mix(in srgb,currentColor 12%,transparent)';
                const card = el('div', `display:flex;flex-direction:column;gap:6px;padding:8px;border-radius:10px;border:${border};background:color-mix(in srgb,currentColor 4.5%,transparent);cursor:pointer;`);
                card.className = 'fwe-card';

                const thumb = el('div', 'position:relative;height:118px;border-radius:7px;overflow:hidden;background:color-mix(in srgb,currentColor 9%,transparent);display:flex;align-items:center;justify-content:center;');
                if (item.previewUrl) {
                    const img = el('img', 'width:100%;height:100%;object-fit:cover;display:block;');
                    img.loading = 'lazy';
                    img.src = item.previewUrl;
                    thumb.appendChild(img);
                } else {
                    thumb.appendChild(el('span', 'opacity:0.65;font-size:12px;font-weight:500;', KIND_LABEL[item.kind] || item.kind));
                }

                // Top-left kind badge
                thumb.appendChild(el('span', 'position:absolute;top:6px;left:6px;padding:2px 6px;border-radius:5px;background:rgba(15,23,42,0.72);color:#fff;font-size:10px;font-weight:500;', KIND_LABEL[item.kind] || item.kind));

                // Top-right badges (rating / bound / selected)
                const rightBadges = el('div', 'position:absolute;top:6px;right:6px;display:flex;gap:4px;align-items:center;');
                if (rating > 0) {
                    rightBadges.appendChild(el('span', 'padding:2px 5px;border-radius:5px;background:rgba(15,23,42,0.78);color:#fbbf24;font-size:10px;font-weight:600;', `★${rating}`));
                }
                if (isBound) {
                    rightBadges.appendChild(el('span', 'padding:2px 5px;border-radius:5px;background:rgba(79,70,229,0.88);color:#fff;font-size:10px;font-weight:500;', '♪ 已绑定'));
                }
                if (batchMode) {
                    rightBadges.appendChild(el('span', `width:18px;height:18px;border-radius:5px;display:inline-flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;background:${isSelected ? '#4f46e5' : 'rgba(15,23,42,0.65)'};color:#fff;border:1px solid rgba(255,255,255,0.4);`, isSelected ? '✓' : ''));
                }
                thumb.appendChild(rightBadges);

                // Hover muted video preview for local / WE video items
                if (isVideo && item.fileUrl) {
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
                            v.src = item.fileUrl;
                            v.muted = true;
                            v.defaultMuted = true;
                            v.volume = 0;
                            v.loop = true;
                            v.playsInline = true;
                            v.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:cover;';
                            thumb.appendChild(v);
                            activePreviewVideos.add(v);
                            previewVideo = v;
                            Promise.resolve(v.play()).catch(() => {});
                        }, 180);
                    });
                    thumb.addEventListener('mouseleave', stopPreview);
                }

                card.appendChild(thumb);
                card.appendChild(el('div', 'font-size:12px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;', item.title));

                const footer = el('div', 'display:flex;justify-content:space-between;align-items:center;gap:4px;');
                const tagHint = (meta?.customTags?.length ? meta.customTags : item.tags || []).slice(0, 2).join(' · ');
                footer.appendChild(el('span', 'font-size:10px;opacity:0.65;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;', tagHint || (isCurrent ? '当前播放中' : item.origin.toUpperCase())));

                const ops = el('div', 'display:flex;gap:4px;flex-shrink:0;');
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
                        drawGrid();
                        return;
                    }
                    void runAction(() => controller.selectExplicit(item.id), `已切换为「${item.title}」`);
                });
                gridWrap.appendChild(card);
            }
        };

        drawGrid();
    };

    const unsub = controller.subscribe(() => render());
    render();

    return () => {
        disposed = true;
        cleanupPreviewVideos();
        unsub();
        styleEl.remove();
        root.remove();
    };
};
