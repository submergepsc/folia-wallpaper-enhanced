const rowStyle = 'display:flex;align-items:center;gap:6px;flex-wrap:wrap;';
const fieldStyle = 'font-size:12px;color:inherit;background:transparent;border:1px solid color-mix(in srgb,currentColor 22%,transparent);border-radius:6px;padding:5px;';

export function choice(el, label, values, selected, change) {
    const select = el('select', fieldStyle);
    select.title = label;
    select.setAttribute('aria-label', label);
    for (const [value, text] of values) {
        const option = el('option', '', text);
        option.value = value;
        option.selected = selected === value;
        select.appendChild(option);
    }
    select.addEventListener('change', () => change(select.value));
    return select;
}

export function createRemoteControls({ el, btn, controller, runAction, report, render }) {
    let importing = false;
    let url = '';
    let preview = null;
    const remote = controller.remote;
    const sync = (sourceId) => runAction(async () => {
        const { results } = await remote('syncSource', { sourceId });
        if (!results.length) return report('没有启用的远程源');
        const failed = results.filter((it) => !it.ok).length;
        report(failed ? `${failed} 个来源同步失败，已保留上次目录` : `已同步 ${results.length} 个 R2 来源`);
    });

    function actions(row, snap) {
        const enabled = snap.state.includeRemote !== false;
        row.appendChild(btn(enabled ? 'R2库: 开' : 'R2库: 关', () => runAction(async () => {
            await remote('setIncludeRemote', { enabled: !enabled });
            report(enabled ? '已关闭 R2 库' : '已开启 R2 库');
        }), enabled ? 'default' : 'primary'));
        row.appendChild(btn('同步 R2', () => sync()));
        row.appendChild(btn(importing ? '收起导入' : '导入 R2 画廊', () => {
            importing = !importing;
            preview = null;
            render();
        }));
    }

    function importForm(row) {
        if (!importing) return;
        const form = el('div', rowStyle + 'width:100%;max-width:100%;min-width:0;box-sizing:border-box;');
        row.appendChild(form);
        if (preview) {
            form.appendChild(el('span', 'overflow-wrap:anywhere;', `${preview.name} · 动态 ${preview.videoCount} · 纯图片 ${preview.imageOnlyCount} · ${preview.mediaOrigin}`));
            form.appendChild(btn('确认导入', () => runAction(async () => {
                const local = preview.projectDir;
                const result = local ? await remote('importProject', { projectDir: local }) : await remote('addUrlSource', { url });
                importing = false;
                preview = null;
                url = '';
                report(`已导入 ${result.source.name}，默认显示 ${result.source.videoCount} 组动态壁纸`);
            }), 'primary'));
            form.appendChild(btn('返回', () => { preview = null; render(); }));
            return;
        }
        form.appendChild(btn('选择本地项目', () => runAction(async () => {
            const picked = await remote('pickProject');
            if (!picked.canceled) preview = picked.preview;
        })));
        const input = el('input', fieldStyle + 'min-width:min(120px,100%);max-width:100%;box-sizing:border-box;flex:1 1 180px;');
        input.type = 'url';
        input.placeholder = 'HTTPS 站点或目录 URL';
        input.value = url;
        input.addEventListener('input', () => { url = input.value.trim(); });
        form.appendChild(input);
        form.appendChild(btn('检查站点', () => runAction(async () => {
            const checked = url;
            const result = await remote('probeUrl', { url: checked });
            if (url === checked) preview = result.preview;
        })));
    }

    function sources(body, info) {
        for (const provider of info.providers) {
            body.appendChild(el('div', 'opacity:0.75;', provider.label + ' · ' + provider.id));
        }
        for (const source of info.sources) {
            const sourceId = source.id;
            const update = (patch) => runAction(() => remote('updateSource', { sourceId, patch }));
            const group = el('div', 'display:flex;flex-direction:column;gap:5px;border-top:1px solid color-mix(in srgb,currentColor 12%,transparent);padding-top:6px;');
            group.appendChild(el('div', 'font-weight:600;overflow-wrap:anywhere;', `${source.name} · ${source.videoCount} 动态 / ${source.itemCount} 组`));
            group.appendChild(el('div', 'opacity:0.7;overflow-wrap:anywhere;', [source.siteOrigin, source.mediaOrigin].filter(Boolean).join(' · ')));
            if (source.lastSyncError) group.appendChild(el('div', 'color:#d97706;', source.lastSyncError));
            const row = el('div', rowStyle);
            row.appendChild(btn(source.enabled ? '停用' : '启用', () => update({ enabled: !source.enabled })));
            row.appendChild(choice(el, '媒体模式', [['video-only', '仅动态'], ['auto', '自动'], ['image-only', '仅图片']],
                source.mediaMode, (mediaMode) => update({ mediaMode })));
            row.appendChild(choice(el, '画质', [['hd', '高清原片'], ['lite', '轻量预览']],
                source.videoQuality, (videoQuality) => update({ videoQuality })));
            row.appendChild(choice(el, '缓存策略', [['auto-lru', '自动缓存'], ['thumbs-only', '仅缩略图']],
                source.cachePolicy, (cachePolicy) => update({ cachePolicy })));
            row.appendChild(btn('同步', () => sync(sourceId)));
            row.appendChild(btn('删除来源', () => runAction(() => remote('removeSource', { sourceId }), '已移除本机来源，云端文件保持不变'), 'danger'));
            group.appendChild(row);
            if (source.mediaMode === 'image-only' && source.importKind === 'builtin') {
                group.appendChild(el('span', 'opacity:0.75;', '内置源只有视频。切回仅动态或自动即可显示。'));
            }
            body.appendChild(group);
        }
        if (!info.sources.some((s) => s.id === 'r2-default')) {
            body.appendChild(btn('恢复内置 R2 源', () => runAction(() => remote('restoreDefault'))));
        }
    }
    return { actions, importForm, sources };
}

export const kindLabel = (item, labels) => item.origin === 'remote'
    ? (item.kind === 'video' ? 'R2 视频' : 'R2 图片') : labels[item.kind] || item.kind;
