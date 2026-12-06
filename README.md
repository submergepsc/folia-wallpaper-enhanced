# 壁纸引擎（增强版） (`folia-wallpaper-enhanced`)

面向 **Folia 0.8+**（Folium）的统一视觉背景与音乐氛围引擎：融合 **Wallpaper Engine（Scene / Web / Video）**、**本机图片/视频/文件夹批量导入**与 **GLSL / Shader 程序化背景**，提供独立宽屏壁纸画廊、智能合集、音乐绑定、歌曲时间轴与双主题卡片设置面板。

## 核心功能（v0.7.0）

- **Wallpaper Engine 完整兼容**
  - 自动通过 Windows Steam 注册表与 `libraryfolders.vdf` 扫描创意工坊、自建项目、自带项目与 WE 本地播放列表。
  - `we-scene` 在独立 origin iframe 中经 WebWallGL 实时渲染（失败自动降级静态海报），`we-web` 在严格沙箱中运行并桥接 WE 音频与媒体接口。
  - 解析 WE `project.json` 中的用户属性（`bool` / `slider` / `combo` / `color` / `text`），支持在 Folia 内实时调节与一键重置。
- **批量本地媒体与热监听**
  - 支持多选图片/视频、16 层文件夹递归扫描（跳过符号链接，上限 4096 项）、一键导入 WE 本地文件、失效引用重新定位与一键清理。
  - **文件夹热监听（Watch Folder）**：支持「导入并监听文件夹」，放入新图片/视频自动增量去重入库。
- **独立宽屏壁纸画廊 & 播放页快捷控件**
  - 在 Folia 首页导航新增整页 **「壁纸画廊」**（`homeTabs`）：宽屏网格浏览、星级（`★5`）与已绑定（`♪ 已绑定`）角标、鼠标悬停视频静音预播、以及多选批量加入合集/打标签/拉黑。
  - 在播放页进度条右侧提供极简快捷按钮（`progressButtons`，可在设置中开关）：**左键切换下一张壁纸，右键锁定/解锁当前壁纸**。
- **可解释调度、轮换与音乐联动**
  - 优先级：`手动锁定 > 歌曲时间轴 > 歌曲绑定 > 专辑绑定 > 歌手绑定 > 当前合集/智能合集 > 全库回退`。
  - 支持洗牌袋（整轮不重复）、**封面色系匹配**（本地主色相距离算法）、确定性随机、顺序轮换；支持切歌、视频播完 N 次、图片停留（秒/分钟）、固定间隔（秒/分钟）与暂停同步。
  - 支持手动合集、**智能合集**（按来源/类型/关键词/标签/收藏/最低星级动态求值）、收藏、黑名单、星级评分与自定义标签。
  - 支持**歌曲背景时间轴**（按播放秒数自动切壁纸与切换氛围粒子）、视频跟随歌曲进度（250ms 漂移阈值 + 循环边界对齐）与**副歌（`isChorus`）高潮氛围增强**。
- **GLSL 着色器、画面后期与性能控制**
  - 内置 3 套音频响应 WebGL 着色器（`极光流影`、`声波星云`、`霓虹海浪`），内置自定义 GLSL 片段着色器编辑器。
  - 5 种切图转场（柔和淡入 / 缩放溶解 / 模糊溶解 / 轻推切换 / 无转场）、前景氛围粒子（微雪 / 细雨 / 浮尘）、鼠标微视差、Ken Burns 静态图运镜、对比度/色温/胶片颗粒、歌词区局部压暗、自动亮度可读性补偿与深夜柔和压暗。
  - 可调 **FPS 帧率上限**（15 / 30 / 60 FPS），支持脱敏 JSON 配置导入导出与单写者原子持久化（带 `.bak` 损坏恢复）。
  - 5 个全局快捷键命令：下一张壁纸、上一张壁纸、锁定/解锁当前壁纸、绑定当前歌曲、切换前景氛围粒子。

## 安装与使用

1. 在 Folia「设置 → 模组」中开启「社区模组」。
2. 将本模组文件夹放入 `%APPDATA%\Folia\mods\folia-wallpaper-enhanced`（或拖入 `npm run build` 生成的 `.zip`）。
3. 启用 **「壁纸引擎（增强版）」** 并在「设置 → 外观 → 背景」中选择它即可。

> 从旧 ID `folia-wallpaper-enhance` 升级时，新版首次加载会自动迁移本机的壁纸索引、收藏、合集、绑定与预设。

## 权限说明

- `filesystem.data`：用于在 `mods-data/folia-wallpaper-enhanced/files/` 持久化壁纸索引、合集、绑定规则、场景预设、评分/标签与自定义着色器配置；不上传任何用户数据。

## 开发与验证

```powershell
# 运行全部 37 项单元、集成与性能基准测试
npm test

# 使用 Folia 宿主校验器检查清单与权限
npm run check

# 部署到本机 %APPDATA%\Folia\mods\folia-wallpaper-enhanced（带热重载缓存戳）
npm run deploy
```

## 许可与致谢

- 本项目采用 **MIT License**（见 [LICENSE](./LICENSE)）。
- Wallpaper Engine 扫描、Scene 包解析与隔离渲染底座（`src/main/we-engine-core.cjs`、`src/main/scene.cjs`）部分复用自 [folia-wallpaper-engine](https://github.com/zaixiaxingzhang/folia-wallpaper-engine)（MIT，作者 飛.）。
- 内置场景渲染引擎 `vendor/webwallgl.global.min.js` 来自 [webwallgl](https://github.com/oneincase/webwallgl) v3.0.0（MIT，作者 oneincase），完整声明见 [THIRD_PARTY_NOTICES.txt](./THIRD_PARTY_NOTICES.txt)。
