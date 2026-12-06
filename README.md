# 壁纸引擎（增强版） (`folia-wallpaper-enhanced`)

一个给 **Folia 0.8+** 换播放页背景的模组。可以把 **Wallpaper Engine 壁纸**、**本地图片/视频文件夹**和**内置动态着色器**放进同一个壁纸库里统一管理，支持批量导入、自动去重、定时/切歌自动轮换、给特定歌曲或歌手固定壁纸、画面调色和快捷切图。

模组主要包含两个界面：**「歌词样式 → 背景」右侧设置面板** 和 **首页「壁纸画廊」独立宽屏页**。

## 效果演示

<!--https://github.com/user-attachments/assets/9840d9bc-0b4a-4043-ac0c-598ebeee1d39  -->

https://github.com/user-attachments/assets/f7ecde22-790a-42d0-a7fc-32fbbdc95e2e

---

## 一、背景设置面板（歌词样式 → 背景 → 壁纸引擎（增强版））

设置面板按用途分成 5 个页签：**当前背景**、**壁纸库**、**合集与绑定**、**轮换与预设**、**配置与诊断**，所有修改即时生效并自动保存。

### 1. 当前背景
- 显示当前壁纸缩略图、来源类型、**命中原因**（比如“智能合集轮换”“歌曲专属绑定”“手动锁定”）以及正在播放的歌曲。
- **快捷控制**：`上一张`、`下一张`、`锁定当前`、`收藏`、`拉黑并跳过`。
- **快速绑定**：听歌时一键把当前壁纸绑定到 `当前歌曲`、`当前专辑` 或 `当前歌手`（按音源 + ID 区分，不同平台同名歌不会串）。
- **单张壁纸精调**（只影响这一张，支持一键恢复默认）：
  - 独立适配模式：铺满裁剪（Cover）、完整显示（Contain）、**竖图模糊填充**；
  - `焦点 Y` 滑块（竖图或人物头被裁掉时调整上下位置）；
  - 独立亮度微调、1–5 星评分、自定义标签（逗号分隔）；
  - 视频壁纸还支持独立倍速、跟随歌曲进度同步及秒数偏移；带自定义属性的 Wallpaper Engine 壁纸会在这里直接列出对应开关/滑块/配色。

<img src="./docs/screenshots/panel-current.jpg" alt="当前背景页签" width="640" />

### 2. 壁纸库
- **快速入口与导入**：一键打开首页「宽屏画廊」，支持 `批量导入图片或视频`、`导入文件夹`（最多 16 层子目录，上限 4096 项）、`导入并监听文件夹`（往目录放新文件自动入库）、`导入 WE 本地文件`、`重新扫描`、`清理失效引用`。
- **搜索与筛选**：按标题、标签或 Workshop ID 搜索，按来源（WE / 本地 / 着色器）、类型、状态和「仅看收藏」筛选。
- **自动缩略图与无损移除**：没有封面图的本地视频和 WE 视频会自动抽帧缓存；本地条目点「移除」只删 Folia 里的引用，不会删硬盘原文件，文件移动后可点「重新定位」找回。

<img src="./docs/screenshots/panel-library.jpg" alt="壁纸库页签" width="640" />

### 3. 合集与绑定
- **手动合集**：自己建分组，把当前壁纸加进合集，支持设为当前轮换池、绑定给当前歌手或删除。
- **智能合集**：按 `来源`、`关键词/标签（留空不限）`、`最低星级（3星+ / 4星+ / 仅5星）` 动态筛选壁纸，下方直接显示实际命中数和生效规则（例如 `全部来源 · ≥3星`），新导入的壁纸满足条件也会自动归入。
- **歌曲背景时间轴**：给当前歌曲设置时间点（如第 0 秒、第 45 秒），播到对应秒数自动切换指定壁纸并可联动切换前景氛围粒子。
- **音乐绑定规则 & 黑名单**：集中查看、临时禁用或删除已创建的歌曲/专辑/歌手绑定；拉黑的壁纸可以随时移出黑名单。
- **生效优先级**：`手动锁定 > 歌曲时间轴 > 歌曲绑定 > 专辑绑定 > 歌手绑定 > 当前合集/智能合集 > 全库轮换`。

<img src="./docs/screenshots/panel-collections.jpg" alt="合集与绑定页签" width="640" />

### 4. 轮换与预设（5 张功能卡片）

#### 轮换规则
- **随机策略**：`洗牌袋（整轮不重复）`、`封面色系匹配`（按专辑封面主色调挑色系相近的壁纸）、`确定性随机`、`顺序轮换`。
- **播放模式 & 轮换触发**：支持固定单张或自动轮换；可按切歌、视频完整播完 N 遍、静图停留时长、**固定时间间隔（支持按秒或分钟设置）**或每小时自动切换。
- **播放同步**：支持「暂停时同步暂停」以及「视频跟随歌曲进度」（漂移超过 250ms 才对齐，避免卡顿）。

<table>
  <tr>
    <td align="center"><img src="./docs/screenshots/card-rotation-strategy.png" alt="随机策略" width="320" /><br /><sub>随机策略选项</sub></td>
    <td align="center"><img src="./docs/screenshots/card-rotation-interval.png" alt="定时与同步" width="320" /><br /><sub>定时切换（秒/分钟）与播放同步</sub></td>
  </tr>
</table>

#### 画面与调色 / 动态与氛围特效
- **画面与调色**：画面适配、模糊度、全局压暗、**歌词区局部压暗**（支持顶部 / 居中 / 底部）、暗角强度、饱和度、对比度、冷暖色温偏移、胶片颗粒。
- **动态与氛围特效**：5 种切图转场（柔和淡入 / 缩放溶解 / 模糊溶解 / 轻推切换 / 无转场）、前景氛围粒子（关闭 / 微雪 / 细雨 / 浮尘星光）、鼓点推拉、鼠标微视差、静态图 Ken Burns 缓慢运镜、副歌高潮增强。

<table>
  <tr>
    <td align="center"><img src="./docs/screenshots/card-color.png" alt="画面与调色" width="320" /><br /><sub>画面与调色</sub></td>
    <td align="center"><img src="./docs/screenshots/card-effects.png" alt="动态与氛围特效" width="320" /><br /><sub>动态与氛围特效</sub></td>
  </tr>
</table>

#### 智能与性能 / 场景视觉预设
- **智能与性能**：渲染帧率上限（15 / 30 / 60 FPS）、**自动亮度可读性补偿**（过亮背景自动微压暗保护歌词）、**深夜时段柔和压暗**（19:00–06:00）、播放页进度条快捷换图按钮开关、主题取色（关闭 / 跟随壁纸 / 跟随专辑封面）。
- **场景视觉预设**：把当前调好的一整套画面与特效参数起名保存，以后一键套用或删除。

<table>
  <tr>
    <td align="center"><img src="./docs/screenshots/card-smart.png" alt="智能与性能" width="320" /><br /><sub>智能与性能</sub></td>
    <td align="center"><img src="./docs/screenshots/card-presets.png" alt="场景视觉预设" width="320" /><br /><sub>场景视觉预设</sub></td>
  </tr>
</table>

### 5. 配置与诊断
- **自定义 GLSL 着色器**：自带 3 个音频响应着色器（`极光流影`、`声波星云`、`霓虹海浪`），不装 Wallpaper Engine 也能用；这里可以粘贴/编写自定义 GLSL 片段着色器并保存进壁纸库。
- **配置导出 / 导入**：把合集、绑定、时间轴、预设、评分标签和自定义着色器导出成 JSON 文本备份或合并导入（不含本机硬盘路径）。
- **运行诊断**：查看当前模组版本、WE/本地壁纸数、热监听目录数、活跃帧服务与存储位置。

---

## 二、首页「壁纸画廊」独立宽屏页

Folia 首页顶部导航会多出一个 **「壁纸画廊」** 页签，专门用来大屏浏览、筛选和批量管理壁纸：

<img src="./docs/screenshots/gallery.jpg" alt="首页壁纸画廊" width="640" />

- **固定顶栏与导入去重**：顶部固定显示统计数、**`WE库: 开/关`** 一键开关和快捷操作（导入图片/视频、导入文件夹、监听文件夹、重扫、清理失效）；自动对同路径/同内容文件去重，导入遇到同名但内容不同的文件会弹窗询问是否替换（默认不替换）。
- **多条件筛选 & 合集查看 & 矩阵分页**：支持关键词搜索以及按**合集（手动合集 / 智能合集）**、来源、类型、星级、收藏和**已拉黑视图**筛选；查看手动合集时可直接移出单张或批量移出；每页按 `4 / 6 / 8 / 10 行` 自动对齐当前列数（7 列屏对应 `28 / 42 / 56 / 70 张/页`），保证每页都是完整矩阵。
- **视频自动缩略图 & 悬停预播**：本地视频和无封面 WE 视频自动单路抽帧并缓存到 IndexedDB，跨重启秒开；鼠标悬停在视频卡片上静音预播。
- **多选批量处理**：开启「多选」可全选当前结果，一次性加入合集、打标签、拉黑，或点 **「从 Folia 删除所选」** 清理本地引用并隐藏所选 WE 壁纸（不删除硬盘原文件）。

<table>
  <tr>
    <td align="center"><img src="./docs/screenshots/gallery-filter-source.png" alt="来源筛选" width="150" /><br /><sub>来源筛选</sub></td>
    <td align="center"><img src="./docs/screenshots/gallery-filter-kind.png" alt="类型筛选" width="150" /><br /><sub>类型筛选</sub></td>
    <td align="center"><img src="./docs/screenshots/gallery-filter-rating.png" alt="星级筛选" width="150" /><br /><sub>星级筛选</sub></td>
    <td align="center"><img src="./docs/screenshots/gallery-pager-rows.png" alt="矩阵分页" width="150" /><br /><sub>矩阵分页</sub></td>
  </tr>
</table>

### 多选批量操作
点顶栏「多选」进入批量模式，支持点选卡片、**全选当前筛选结果**或**清空选择**，然后一次完成：
- **加入所选合集 / 新建合集**：把勾选的壁纸批量归入已有手动合集，或在下拉框选 `+ 新建合集…` 输入名称后一键新建并加入；
- **批量打标签**：输入多个标签（逗号/空格分隔），一次写进所选壁纸（方便后续搜索或智能合集命中）；
- **批量拉黑**：一次加入黑名单跳过轮换（随时可恢复）；
- **从 Folia 删除所选**：批量移除本地引用并隐藏所选 WE 壁纸（不会删除硬盘原文件）。

<img src="./docs/screenshots/gallery-batch.jpg" alt="画廊多选批量操作" width="640" />

---

## 三、支持的壁纸来源与快捷操作

- **Wallpaper Engine 兼容**：自动通过 Steam 注册表与 `libraryfolders.vdf` 扫描创意工坊、自建项目、自带项目与 WE 本地列表，支持 `Scene`（实时渲染 + 失败降级静态图）、`Web`（独立沙箱 + 音频与曲目桥接）、`Video`（默认静音）。
- **播放页快捷按钮**：进度条右侧图标按钮，**左键换下一张，右键锁定/解锁当前壁纸**。
- **5 个全局快捷键命令**（在 Folia「设置 → 全局快捷键」中绑定）：`下一张壁纸`、`上一张壁纸`、`锁定 / 解锁当前壁纸`、`切换前景氛围粒子`、`将当前壁纸绑定到正在播放的歌曲`。

---

## 安装方法

1. 打开 Folia，进入「设置 → 模组」，打开 **社区模组** 开关。
2. 通过模组市场安装，或者把本模组文件夹放到 `%APPDATA%\Folia\mods\folia-wallpaper-enhanced`（也可以直接把打包好的 `.zip` 拖进模组面板）。
3. 启用 **壁纸引擎（增强版）**，然后去「设置 → 外观 → 背景」选中它。

> 之前用过旧 ID `folia-wallpaper-enhance` 的话，升级后会自动把旧数据迁过来。

---

## 权限说明

只申请两项权限，**不联网、不上传任何数据**：
- `filesystem.data`：保存壁纸引用列表、合集、绑定、时间轴、预设、评分标签和自定义着色器（存在 `mods-data/folia-wallpaper-enhanced/files/`，带 `.bak` 备份防损坏）。
- `theme.write`：仅在你打开「主题取色」时用来跟随壁纸/封面改主题色，关掉模组时会自动还原。

---

## 开发与打包命令

```powershell
npm test        # 运行全部 43 项单元、集成和性能测试
npm run check   # 用 Folia 官方脚本校验 mod.json、API 和权限
npm run deploy  # 部署到本机 %APPDATA%\Folia\mods\folia-wallpaper-enhanced
npm run build   # 打包成可导入 Folia 的 .zip 文件
```

---

## 许可与致谢

- 本项目使用 **MIT 协议**（见 [LICENSE](./LICENSE)）。
- Wallpaper Engine 扫描、Scene 包解析与隔离渲染底层（`src/main/we-engine-core.cjs`、`src/main/scene.cjs`）部分复用自 [folia-wallpaper-engine](https://github.com/zaixiaxingzhang/folia-wallpaper-engine)（MIT，作者 飛.）。
- 内置场景引擎 `vendor/webwallgl.global.min.js` 来自 [webwallgl](https://github.com/oneincase/webwallgl) v3.0.0（MIT，作者 oneincase），详情见 [THIRD_PARTY_NOTICES.txt](./THIRD_PARTY_NOTICES.txt)。
