# Folia Wallpaper 开发设计文档

> **项目定位**：面向 Folia Major 播放页面的高级壁纸背景 Mod（Folium）。
> 
> **文档版本** v0.4.0 · 2026-12-06。本文件记录设计、当前实现和验证范围。
> 
> **验证基线** Windows 上的 Folia 0.8.2 源码加载器与 Folium 1.10 契约。桌面播放页和用户的 Workshop 素材另行验收。

## 目录

0. 当前构建与兼容性
1. 产品定位与范围
2. 上游调研与技术决策
3. 功能需求与优先级
4. 用户交互与界面
5. 技术架构与目录结构
6. 数据模型与持久化
7. 渲染、调度与音乐联动
8. Folium 集成与兼容性
9. 性能、安全与稳定性
10. 开发路线、任务与验收
11. 测试与发布
12. 待决策事项与参考资料

## 0. 当前构建与兼容性

模组 ID 为 `folia-wallpaper-enhanced`，背景名称为「壁纸引擎（增强版）」。首次加载新版数据时，从同一 Folia 配置目录读取旧 ID `folia-wallpaper-enhance` 的壁纸索引、收藏、合集、绑定和预设。已有新版数据优先。新版以新 ID 保存独立数据，旧版来源文件继续保留。启用后在 Folia 播放页选择新版背景。

| 能力 | 当前实现 | 验证范围 |
| --- | --- | --- |
| 安装、导入与持久化 | ZIP 安装，批量本地导入、旧 ID 迁移、失效文件重新定位 | Folia 0.8.2 源码安装器与加载器，在隔离目录中使用模拟的 Electron API。迁移、回环服务和资源释放有集成测试 |
| 主题联动 | 播放页可跟随壁纸海报或封面，默认关闭。手动主题与其他模组优先 | Chromium 验证静态图取色和手动主题接管，单元测试覆盖过期取样、外部覆盖和卸载释放 |
| 壁纸库与调度 | 搜索、分页、智能合集、手动选择、歌曲绑定、按秒切换 | Chromium 验证实时搜索、大库翻页、重连、定时模式下的歌曲绑定和时间轴回跳 |
| WE Web | 隔离网页、媒体与频谱接口、用户属性 | 自建 Web 壁纸在 Chromium 内收到三类消息。代表性 Workshop 网页待实测 |
| WE Scene | WebWallGL 隔离渲染、海报回退 | 验证引擎资源可用、主页面消息和损坏场景回退。真实 Scene 的脚本、着色器与 3D 画面待实测 |
| 视频与导出 | 浏览器媒体解码，播放进度对齐，导出以封面或纯色兜底 | Chromium 播放并定位了自建 WebM 样例。其他编码、Folia 导出和 OBS 需要逐项验收 |
| 内置 Shader | 三个 WebGL 背景、氛围层和视觉预设 | 三个内置着色器在 Chromium 编译并绘制。自定义着色器的性能取决于素材和设备 |
| 可读性和性能 | 海报亮度取样、歌词区遮罩、深夜压暗、可选帧率上限 | 亮度与时段算法有单元测试。真实素材的 CPU、GPU 和可读性仍按第 9 节测量 |

项目的 Folia 源码基线为 `a82d000d0`，复用的旧模组参考基线为 `a1017ae`，WebWallGL 固定在随包分发的 3.0.0 版本。宿主接口以 0.8.2 的公开契约和本地校验器为准。

本次 Windows 构建通过 32 项自动化测试、Folium 清单校验、Chromium 播放与设置联调，以及隔离的 ZIP 安装、禁用和部署备份验证。

## 1. 产品定位与范围

### 1.1 项目愿景

将 Folia 的播放页背景从单一视觉素材扩展为可管理、可配置、可组合、可随音乐变化的视觉场景系统。

核心原则：**任何受支持的壁纸都能成为音乐背景；任何歌曲都能拥有自己的视觉场景；背景能够响应正在播放的音乐。**

Wallpaper Engine（以下简称 WE）兼容是必须保留的底座，而不是唯一特色。项目应独立维护仓库、版本、测试与发布产物，但运行时仍是 Folia 的 Mod，不开发独立桌面应用，不修改用户操作系统壁纸。

### 1.2 目标用户与典型场景

| 用户场景 | 期望体验 |
| --- | --- |
| 已有大量 WE 壁纸 | 在 Folia 中扫描、预览、选择和播放，不重复下载 |
| 使用本地图片或视频 | 批量导入、创建合集、按切歌或时间自动轮换 |
| 喜欢沉浸式歌词 | 背景保持美观，歌词区域具有足够对比度 |
| 有特定歌曲审美 | 为歌曲、专辑等绑定背景或背景合集 |
| 喜欢自定义视觉 | 为任意背景附加调色、粒子、视差、音频响应效果 |
| 有大量壁纸 | 通过标签、搜索、收藏和智能合集快速找到素材 |

### 1.3 非目标

- 不提供 Windows WorkerW、Linux 桌面壁纸宿主、多显示器桌面管理、桌面组件或独立播放器。
- 不重写 Folia 歌词渲染器，不通过未公开 DOM 或内部状态实现核心功能。
- 不承诺百分之百复现所有 WE 场景、脚本、材质和第三方组件。
- 不绕过 Steam 订阅、付费内容许可或第三方资源服务访问限制。
- 首版不要求在线社区、云同步、AI 生成、完整时间轴编辑器或跨平台原生捕获。

## 2. 上游调研与技术决策

### 2.1 已有项目与可复用方向

| 项目 | 可参考能力 | 本项目决策 |
| --- | --- | --- |
| Folia Major / Folium [1–4] | 背景注册、公开事件、音频、设置、生命周期、RPC | 宿主公开契约为唯一稳定集成边界 |
| folia-wallpaper-engine [5] | WE 导入与渲染、媒体联动、静态降级、安全隔离、过渡与可读性策略 | 优先评估 MIT 上游复用；不将已有功能误称为本项目创新 |
| WebWallGL [6] | 浏览器内 WE Scene / Web / Video 渲染 | 固定可用版本，通过适配器接入，不自行重写引擎 |
| dsh-wallpaper-engine [7] | 资源供给、隔离渲染页与 WE 适配 | 参考实现，逐项确认许可及宿主差异 |
| WE 官方开发文档 [8] | 壁纸项目、属性、脚本和媒体接口语义 | 用于兼容性测试和接口映射 |

公开上游已具备多类壁纸渲染、音频反馈、歌词可读性处理及切换优化。因此本项目差异化优先落在**统一资源库、可解释的音乐背景绑定、统一调度与图层/效果预设**，而不是重复实现所有基础能力。

截图中提到 `local-files.cjs`、`rotation.mjs`、`scene.cjs` 和既有测试；这些是候选复用点，不代表本次已检查其本地代码或测试结果。

### 2.2 关键架构决策（ADR）

| 编号 | 决策 | 理由 / 代价 |
| --- | --- | --- |
| ADR-01 | 一个独立 Mod，统一背景注册入口 | 避免每种素材注册独立背景导致设置分裂 |
| ADR-02 | 先复用现有渲染底座，再渐进重构 | 保留 WE 兼容性与既有测试；须追踪上游版本和许可证 |
| ADR-03 | 渲染器、资源库、调度器分离 | 壁纸如何选择与如何绘制相互独立 |
| ADR-04 | 主进程处理文件与索引，客户端处理 UI 和合成 | 减少渲染线程阻塞；通过受限 RPC 交换数据 |
| ADR-05 | 第三方 Web/Scene 内容单独隔离 | Mod 本身具有宿主权限，不能让壁纸继承这些权限 |
| ADR-06 | 预览优先静态，正式播放按能力实时渲染 | 控制 GPU 和内存消耗；降级要可见、可诊断 |
| ADR-07 | 先规则匹配，后 AI 匹配 | 可解释、无需额外模型，容易测试 |
| ADR-08 | 先使用模块化 JS（ESM 客户端、CJS 主入口），JSDoc/类型检查 | 兼容截图中的既有文件；若改 TS 须先验证构建与打包流程 |

## 3. 功能需求与优先级

P0 为首个可发布版本必需，P1 为音乐视觉核心能力，P2 为高级增强，P3 为实验性。此处定义目标与验收要求，第 0 节记录当前构建结果。

### 3.1 资源导入、解析与渲染

| ID | 功能 | 优先级 | 验收要点 |
| --- | --- | --- | --- |
| R-01 | WE 创意工坊与用户项目扫描 | P0 | 自动发现可用库；允许手动补充目录；不因单一损坏项目中断 |
| R-02 | WE Scene 实时渲染 | P0 | 代表性场景真实运动；不支持的场景可降级并说明原因 |
| R-03 | WE Web 渲染 | P0 | 沙箱内播放，按能力提供 WE 媒体/音频 shim |
| R-04 | WE Video、本地视频 | P0 | 循环、暂停、静音、适配；支持的编码以实际运行环境为准 |
| R-05 | 本地图片与 GIF 等动图 | P0 | 批量导入、裁剪、静态预览；静态模式下不播放动画 |
| R-06 | 文件夹导入与增量扫描 | P0 | 用户授权目录内自动发现；重复导入不创建重复条目 |
| R-07 | WE 项目用户属性与预设 | P1 | 校验属性类型；仅保存覆盖值；支持恢复默认 |
| R-08 | 网络图片、视频与受限网页 | P2 | 需要显式网络授权、大小限制、缓存及失败处理 |
| R-09 | GLSL / Shader 与程序化背景 | P2 | 在隔离的渲染环境执行；支持编译失败回退 |
| R-10 | 封面衍生背景、MV/AMV | P2 | 使用有权访问的素材；支持无封面和不同时间轴 |

### 3.2 资源库与发现

| ID | 功能 | 优先级 | 验收要点 |
| --- | --- | --- | --- |
| L-01 | 统一壁纸库 | P0 | 本地与 WE 素材同一列表、同一选择模型 |
| L-02 | 搜索、过滤、排序 | P0 | 标题、来源、类型；索引可用时按分辨率、标签 |
| L-03 | 收藏、手动合集 | P0 | 图片、视频、场景可混合；重启恢复 |
| L-04 | 缩略图与静态预览 | P0 | 网格滚动不卡顿；缩略图有缓存；失败显示占位图 |
| L-05 | 历史、黑名单、临时队列 | P1 | 可回到上一个背景；黑名单不参与自动选择 |
| L-06 | 智能合集、评分与自定义标签 | P1 | 条件组合、增量更新、可解释 |
| L-07 | 文件去重与失效修复 | P1 | 来源标识精确去重；哈希为可选补充；失效项可重新关联 |
| L-08 | 在线 Provider | P2 | 先接入一个有明确许可/API 的来源；可搜索、预览、导入 |
| L-09 | 语义搜索、相似图与自动标签 | P3 | 本地模型或用户主动配置的服务；不默认上传资源 |

### 3.3 播放调度与音乐关联

| ID | 功能 | 优先级 | 验收要点 |
| --- | --- | --- | --- |
| S-01 | 手动指定、下一张、上一张、锁定 | P0 | 手动锁定阻止自动切换；解除后恢复规则 |
| S-02 | 顺序、随机、无重复随机 | P0 | 同合集一轮不重复；空合集回退默认 |
| S-03 | 切歌、定时轮换 | P0 | 去抖与切换合并；暂停/不可见时停止不必要的工作 |
| S-04 | 歌曲专属背景或合集 | P1 | 以稳定音乐标识绑定；同名异曲不混淆 |
| S-05 | 专辑、歌手、歌单、曲风规则 | P1/P2 | 有可靠宿主数据才启用；不以标题冒充稳定 ID |
| S-06 | 确定性随机、加权随机 | P1 | 同一歌和种子可复现；权重非法值被拒绝 |
| S-07 | 音乐/视频同步 | P1 | 播放、暂停、seek、循环及偏移处理 |
| S-08 | 歌曲背景时间轴 | P2 | 按音频或歌词时钟切换场景、效果参数 |
| S-09 | 情绪、BPM、封面配色匹配 | P3 | 缺特征自动回到普通规则；允许关闭和手动覆盖 |

### 3.4 视觉效果与 Folia 联动

| ID | 功能 | 优先级 | 验收要点 |
| --- | --- | --- | --- |
| V-01 | 画面适配 | P0 | cover/contain、焦点位置、缩放、平移；无意外变形 |
| V-02 | 基础后处理 | P0 | 模糊、亮度/遮罩、饱和度、暗角；不改变歌词自身样式 |
| V-03 | 背景交叉淡入淡出 | P0 | 新背景就绪后切换；失败保持旧背景；可关闭 |
| V-04 | WE 原生音频响应与媒体信息 | P0 | 使用 Folia 音频数据；暂停时正确衰减、壁纸默认静音 |
| V-05 | 歌词可读性 | P1 | 支持全局/局部遮罩、手动区域；采样不可用时有可靠回退 |
| V-06 | 统一附加效果链 | P1 | 雨雪、粒子、视差、鼓点推拉等作用于任意兼容背景 |
| V-07 | 主题与封面联动 | P1 | 取色、用户主题优先、可撤销；无主题写入接口时仅作用于 Mod |
| V-08 | 场景预设 / 图层组合 | P1/P2 | 可保存背景、滤镜、效果、切换及音频参数的组合 |
| V-09 | 更多转场、LUT、智能构图 | P2 | 效果独立开关、有限参数；高成本项可降级 |
| V-10 | 主体检测、AI 扩图与视差 | P3 | 预处理而非逐帧模型推理；用户授权后执行 |

### 3.5 可维护性与用户体验

- P0：设置持久化、诊断信息、错误回退、资源释放、权限说明、关闭 Mod 后恢复宿主行为。
- P1：导入导出预设、命令面板操作、批量管理、增量扫描取消、配置迁移与缓存管理。
- P2：在线资源适配器、公开扩展接口、预设分享、可选的高级编辑面板。
- P3：AI 匹配解释、按用户偏好推荐、更多自定义渲染器。

## 4. 用户交互与界面

### 4.1 信息架构

在 Folia 背景选择器中注册「壁纸引擎（增强版）」，点击设置进入模组面板。以下为信息架构和交互要求，窄窗口采用紧凑视图。

| 页面 | 主要内容 |
| --- | --- |
| 当前背景 | 海报、标题、来源、类型、运行状态、锁定、前后切换 |
| 壁纸库 | 搜索、过滤、网格、批量操作、导入文件/文件夹、WE 扫描 |
| 收藏与合集 | 自定义合集、智能合集、使用历史、轮换范围 |
| 轮换 | 触发方式、随机策略、时间间隔、暂停策略、默认合集 |
| 音乐关联 | 当前歌曲绑定、规则列表、优先级、匹配原因 |
| 画面与特效 | 裁剪、调色、遮罩、转场、音频响应、效果预设 |
| 在线资源 | 资源来源、搜索、许可说明、下载/缓存状态（P2） |
| 性能与诊断 | FPS 上限、渲染分辨率、失败日志、缓存清理、兼容性 |

### 4.2 三个关键交互流程

1. 首次使用：启用 Mod → 选择背景类型 → 授权本地文件/目录或扫描 WE → 预览 → 应用 → 可选收藏。
2. 音乐关联：播放歌曲 → 在当前背景页点击“绑定当前歌曲” → 选择素材/合集/预设 → 保存 → 下次播放自动生效。
3. 自定义场景：选择背景 → 调整画面与效果 → 用歌词预览检查 → 保存为场景预设 → 绑定歌曲或添加到轮换。

### 4.3 设置归属

简单参数使用 Folium 声明式 `settings`，自定义 `settingsPanel` 负责绘制与读写；资源库和规则等复杂数据使用 Mod 持久化存储。不要将整张壁纸库塞进单个设置值。设置面板打开、关闭或重建不应重新启动主播放背景。

## 5. 技术架构与目录结构

### 5.1 逻辑架构

```mermaid
flowchart TD
  F[Folia / Folium] --> A[Folium Adapter]
  A --> U[Settings Panel / Commands]
  A --> M[Music State & Audio]
  U --> L[Library & Collections]
  M --> S[Selection Scheduler]
  L --> S
  U --> S
  S --> C[Background Controller]
  C --> R[Renderer Registry]
  R --> I[Image / Video]
  R --> W[Isolated WE Scene / Web]
  R --> H[Shader / Generated]
  C --> E[Compositor & Effects]
  I --> E
  W --> E
  H --> E
  E --> B[Folia Background Container]
  L <-->|Validated RPC| P[Main: Scan / Store / Asset Server]
  W -->|Scoped asset URL| P
```

隔离 iframe 不能默认当成可读取的 WebGL 纹理。首版合成器使用 DOM 层与 CSS 后处理实现，跨 iframe 的像素读取、高级 GPU 混合与实时取色必须通过显式安全适配或静态海报实现，不放宽隔离换取特效。

### 5.2 建议目录（最终逻辑边界，非首日全量创建）

```text
folia-wallpaper/
├── mod.json
├── main.cjs                 # 主进程 activate / RPC / cleanup
├── client.mjs               # Folium 注册、依赖组装和生命周期
├── src/
│   ├── main/
│   │   ├── library.cjs
│   │   ├── local-files.cjs
│   │   ├── steam-discovery.cjs
│   │   ├── scene.cjs
│   │   ├── asset-server.cjs
│   │   └── storage.cjs
│   ├── client/
│   │   ├── host-adapter.mjs
│   │   ├── background-controller.mjs
│   │   ├── rotation.mjs
│   │   ├── music-binding.mjs
│   │   ├── transition.mjs
│   │   ├── renderers/       # image / video / we-scene / we-web
│   │   ├── effects/         # filter / parallax / audio / particles
│   │   └── ui/              # library / settings / bindings / diagnostics
│   └── shared/              # schema / constants / pure rule functions
├── vendor/webwallgl/
├── tests/
│   ├── unit/
│   ├── integration/
│   ├── fixtures/            # 自建或许可允许的测试资源
│   └── host-smoke/
├── scripts/                 # check / build / package
├── docs/
│   └── DEVELOPMENT.md
├── README.md
├── CHANGELOG.md
├── LICENSE
└── THIRD_PARTY_NOTICES.txt
```

### 5.3 模块职责与依赖规则

| 模块 | 职责 | 不应承担 |
| --- | --- | --- |
| HostAdapter | 公开接口适配、能力检测、事件规范化 | 具体背景渲染、资源扫描 |
| LibraryService | 资源索引、合集、收藏、查询 | 选择当前背景 |
| Scheduler | 候选过滤、规则优先级、确定性轮换 | DOM、磁盘 I/O、引擎挂载 |
| BackgroundController | 当前/下一背景、并发切换、回退 | 直接解析 WE 包 |
| RendererRegistry | 按素材类型选渲染适配器 | 音乐关联业务逻辑 |
| Compositor | 视觉图层、滤镜、转场与效果 | 修改宿主歌词 DOM |
| AssetService | 授权路径、媒体 URL、Range、缓存 | 任意文件访问或通用网络代理 |
| Settings UI | 状态展示、用户编辑、命令调用 | 直接控制引擎内部状态 |

## 6. 数据模型与持久化

以下为本项目拟定的 TypeScript 接口（用于表达契约），不是 Folium 官方类型；可以用 JSDoc 在 JS 中实现。所有从文件、RPC、导入配置读入的数据须做运行时校验。

```ts
type WallpaperKind = 'image' | 'video' | 'animated-image'
  | 'we-scene' | 'we-web' | 'we-video' | 'shader' | 'generated';

type AssetRef =
  | { source: 'local'; grantId?: string; assetId: string }
  | { source: 'steam'; workshopId: string; assetId: string }
  | { source: 'provider'; providerId: string; remoteId: string; assetId: string };

interface Wallpaper {
  id: string;                 // Mod 自有稳定 ID
  kind: WallpaperKind;
  asset: AssetRef;             // 不向第三方 iframe 暴露磁盘路径
  title: string;
  tags: string[];
  width?: number;
  height?: number;
  durationSeconds?: number;
  previewKey?: string;         // 持久化缓存键，不是临时会话 URL
  status: 'ready' | 'missing' | 'unsupported' | 'invalid';
  createdAt: number;
}

interface Collection {
  id: string;
  name: string;
  wallpaperIds: string[];
}

type Target =
  | { type: 'wallpaper'; id: string }
  | { type: 'collection'; id: string }
  | { type: 'preset'; id: string };

interface BindingRule {
  id: string;
  scope: 'song' | 'album' | 'artist' | 'playlist' | 'custom';
  matchKey: string;            // 经适配器确认的、含音源命名空间的标识
  target: Target;
  enabled: boolean;
  priority: number;
}

interface ScenePreset {
  id: string;
  name: string;
  wallpaperId?: string;
  fit: 'cover' | 'contain';
  focus: { x: number; y: number }; // 0..1
  filters: { blurPx: number; dim: number; saturation: number };
  effects: Array<{ id: string; enabled: boolean; params: Record<string, unknown> }>;
  weProperties?: Record<string, unknown>;
  transition: { type: 'none' | 'fade'; durationMs: number };
}
```

### 6.1 存储策略

| 数据 | 建议存储位置 |
| --- | --- |
| 常用背景参数 | Folium `settings` schema |
| 资源索引、规则、合集、预设 | Mod 数据目录；首版采用带 schemaVersion 的 JSON，规模不足再评估 SQLite |
| 文件授权与真实路径映射 | 宿主文件授权记录或主进程受控索引，禁止第三方渲染器访问 |
| 缩略图、海报、下载 | 独立缓存目录；限制容量，可重建 |
| 播放历史 | 有上限的日志或独立数据表 |
| API 密钥 | 宿主支持的密钥存储；不写入导出配置 |

由主进程统一写入复杂持久化数据，避免 client 与 main 同时覆盖。JSON 使用串行写入、临时文件替换及备份；迁移失败保留原文件。配置导出默认仅含元数据、规则与预设，不捆绑第三方壁纸文件和私人路径。导入时校验 schema、检测冲突、提示缺失素材并重新关联。

### 6.2 身份与去重

WE 优先使用 Workshop ID 或项目来源标识。本地素材在首次导入时分配稳定 ID，重新定位只更改路径，收藏、合集和音乐绑定继续引用原 ID。旧索引按原路径规则恢复 ID。音乐优先使用来源与歌曲 ID 的组合，缺少 ID 时使用来源、歌名和歌手的组合，重名时以宿主的稳定 ID 为准。

## 7. 渲染、调度与音乐联动

### 7.1 渲染器内部契约

```ts
interface RenderInput {
  wallpaper: Wallpaper;
  assetUrl: string;
  staticMode: boolean;
  muted: boolean;
  signal: AbortSignal;
}
interface Renderer {
  mount(container: HTMLElement, input: RenderInput): Promise<RenderSession>;
}
interface RenderSession {
  pause(): void;
  resume(): void;
  resize(width: number, height: number): void;
  dispose(): void;
  seek?(seconds: number): void;
  setAudio?(bands: Float32Array): void;
  setMedia?(snapshot: unknown): void;
  setProperties?(props: Record<string, unknown>): void;
}
```

`mount` 成功仅表示适配器定义的首帧/可用海报已经准备好；能力不支持时不暴露对应控制。每次挂载返回独立会话；`dispose()` 必须幂等。失败或取消时适配器须自行释放尚未交给调用者的资源。

### 7.2 渲染状态机

```mermaid
stateDiagram-v2
  [*] --> Idle
  Idle --> Loading: select
  Loading --> Active: ready
  Loading --> Fallback: timeout/error
  Loading --> Idle: cancel
  Active --> Paused: host pause/hidden
  Paused --> Active: host resume
  Active --> Switching: select next
  Paused --> Switching: manual change
  Switching --> Active: new ready / crossfade
  Switching --> Paused: new ready / host paused
  Switching --> Active: new failed / keep old
  Fallback --> Loading: retry
  Fallback --> Idle: clear
  Active --> Idle: dispose
  Paused --> Idle: dispose
  Switching --> Idle: dispose
```

实际实现用 generation token 与 AbortController 管理异步切换：新请求取消旧请求，旧请求即使晚返回也不得覆盖当前背景，必须释放其会话。最多保留当前实例和预加载实例；过渡结束释放旧实例。卸载时停止全部工作。

### 7.3 降级策略

| 类型 | 首选 | 回退 |
| --- | --- | --- |
| WE Scene | WebWallGL 实时渲染 | 静态合成图（可用时）→ 原始海报 → 默认安全背景 |
| WE Web | 隔离 iframe | 海报 → 默认背景 |
| Video | 原生媒体解码 | 海报 → 默认背景 |
| Image | 图像解码 | 缩略图 → 默认背景 |
| Shader | 实时渲染 | 静态快照 → 默认背景 |

当前背景正常、新背景失败时优先保留当前背景。错误信息在设置或诊断面板显示，不让弹窗干扰音乐。回退默认背景须用已验证的宿主接口或 Mod 自有安全纯色/渐变，不假设可直接切换宿主状态。

### 7.4 选择优先级

1. 手动锁定（包括锁定目标已失效时的明确提示）。
2. 手动选择或用户保存的指定壁纸。
3. 自动模式下当前歌曲的有效时间轴壁纸。
4. 歌曲、专辑、歌手三层绑定。同层先按规则优先级降序，再按固定 ID 排序。
5. 用户选定的轮换池，可用手动合集、智能合集或全库。
6. 安全背景。

候选先过滤失效、黑名单、用户内容过滤条件及不支持的资源。某层无有效候选则进入下一层。每次决策返回 `wallpaperId`、`reason`、`ruleId?`，便于 UI 显示“因为歌曲专属绑定而选中”。手动指定默认作为临时覆盖，是否自动锁定由用户设置决定。歌曲与定时事件同时出现时合并为一次调度，避免重复换图。

随机策略应支持注入随机源：确定性模式使用稳定种子与固定候选排序；无重复模式保存已播放集合或洗牌队列，合集变更后修正队列，不把失效资源继续排队。定时默认按有效播放时间累计，不在暂停时偷偷耗尽轮换时间。

### 7.5 音频与视频同步

- 普通动态背景：独立循环，跟随宿主静止/恢复；不要求与音频时钟一致。
- 歌曲同步视频：以播放位置为基准，考虑配置偏移、媒体起止范围和循环；默认静音。
- 初始同步、用户 seek、重新显示后立即重新对齐；正常播放只在漂移超过阈值时纠正，避免每帧 seek。初始建议阈值 250 ms，后续实测调整。
- 歌词驱动场景：使用歌词时钟而非播放器位置，二者可能因歌词偏移或外部歌词源不同。
- 音频响应：使用宿主频谱/频段能力，适配 WE 所需数组格式；节拍和 BPM 推断属于 Mod 自己的算法，不宣称宿主一定提供。
- 暂停后停止动态计算或按短时间衰减至静止；预览不运行持续音频分析。

### 7.6 图层和歌词可读性

```text
Folia 歌词及播放器 UI（宿主管理）
─────────────────────────────
局部遮罩 / 可读性处理
前景粒子（仍位于歌词后面）
音频响应与视差
调色 / 模糊 / 暗角
基础壁纸（WE / Video / Image / Shader）
─────────────────────────────
Folia 背景容器
```

V1 通过全局/用户指定区域遮罩保证基本可读性。V2 对可信可采样的海报或画面估计亮度，考虑实际歌词颜色，适度更新遮罩；跨域动态画面不可读取时回退海报或手动值。主体避让可先用用户标记焦点，再评估检测模型。不要因追求识别歌词区域访问宿主私有 DOM。

## 8. Folium 集成与兼容性

### 8.1 版本边界

Folia 0.8.0 标签和 0.8.2 本地宿主均声明 `folium: 1` 对应冻结的 1.10 契约。当前模组清单使用 `folia: ">=0.8.0"`，检查以 0.8.2 源码为基线。跨版本发布时按目标宿主复核 `contract.ts`、`mainContract.ts` 和权限表 [1]。

### 8.2 公开接口映射与前置验证

| 能力 | 已查公开接口 / 边界 | 项目接入计划 |
| --- | --- | --- |
| 背景 | `registries.backgrounds`、`FoliumBackgroundDef` | 单一背景入口；预览和导出单独适配 |
| 背景上下文 | `staticMode`、`isPaused()`、`getTheme()`、`getSettings()`、`getCoverUrl()`、`audio`、`onChange()`、`onFrame()`、`onResize()` | 用宿主生命周期和帧调度；具体签名查本地契约 |
| 音乐状态 | `folium.playback.getState()` | 正常播放窗口读取；导出窗口不可依赖该服务 |
| 歌词同步 | `registries.stageLayers`、`FoliumStageContext` | 可选实时播放桥；需 `stageLayers` 权限，不用于预览/OBS/导出 |
| 设置 | `settings` + `settingsPanel` | 声明使用 `key` 和 `defaultValue`，通过 `panelCtx.settings.get()` 和 `set(patch)` 管理 |
| 主题 | `folium.theme`，1.10 主题覆盖 | 通过 `getOverride`、`fromColors`、`apply` 和 `release` 工作，清单声明 `theme.write`，用户开启后才套用 |
| 文件 | `folium.ui.pickFile` 与 main 文件能力 | 验证持久授权、文件夹选择能力及失效行为 |
| 持久化与 RPC | `folium.storage`、`folium.rpc`、main 对应契约 | 验证权限、方法名、数据目录及导出上下文差异 |
| 命令 | `registries.commands` | 可选下一张、收藏、锁定等命令；不抢占播放器快捷键 |

引用接口名称用于设计说明，具体实现不得仅凭本表猜测事件名、权限或参数形状。

**特别注意**：背景上下文本身没有歌曲对象和歌词时钟。正常播放可由公开播放服务补充；精确歌词同步需独立的歌词上下文或受支持的桥接接口。实时 stage layer 不参与导出，因此歌词时间轴的导出兼容不作为首版承诺。优先将可导出的基础视觉效果留在背景容器内。

### 8.3 模组 RPC

| 操作 | 请求 | 返回 |
| --- | --- | --- |
| `library.snapshot` | 可选的刷新标记 | 统一资产、统计与设置状态 |
| `local.pick` / `local.relink` | 选择类型或已登记资产 ID，实际路径由主进程对话框返回 | 导入或定位结果 |
| `state.*` / `config.export` / `config.import` | 操作对应的 ID 或配置数据 | 更新后的状态或脱敏备份 |
| `frame.scene` / `frame.web` | 已登记资产 ID | 独立渲染会话，切换和卸载释放 |
| `diagnostics.get` | 可选过滤 | 脱敏诊断摘要 |

客户端使用 `folium.rpc.call`，主进程使用 `api.rpc.handle`。设置页在客户端分页筛选，文件引用和隔离会话由主进程解析。

## 9. 性能、安全与稳定性

### 9.1 初始性能目标（拟定，非实测）

| 指标 | 初始目标 / 方法 |
| --- | --- |
| 静态预览 | 0 个实时 WE 引擎、无连续动画循环 |
| 同时运行引擎 | 正常最多 1，切换最多 2；低性能模式禁止双引擎重叠 |
| 初始 FPS 上限 | 默认 30，可选 15/30/60；受宿主限制优先 |
| 切换等待 | 默认加载超时 10 s（可按类型配置）；旧背景保持可见 |
| UI 响应 | 本地索引查询/操作 p95 目标 200 ms 内（1 万条合成元数据） |
| 生命周期 | 连续切换 100 次无单调资源泄漏；用 heap/GPU 数据及实例计数验证 |
| 空闲/暂停 | 主动停止背景帧计算、音频推送及不必要的轮询 |
| 缓存 | 初始缩略图 512 MiB 可配置上限；LRU 清理，不删除原始素材 |

测量使用相同设备、相同素材、相同 Folia 基线与相同显示分辨率。记录 CPU、GPU、RAM、帧耗时及采样窗口，不用开发机单次测量声称所有设备性能。

### 9.2 威胁模型

第三方 WE 项目、网页、Shader、压缩包、在线数据均视为不可信输入。Folium 社区 Mod 运行在具有较高权限的宿主环境，清单权限不是隔离边界 [2]。任何壁纸脚本都不得访问 Node、Electron IPC、Folium 对象、密钥、宿主文件或通用主进程 RPC。

| 风险 | 必须实现的防护 |
| --- | --- |
| 路径穿越及符号链接逃逸 | 解码并规范化路径，验证 realpath 在授权根目录内；拒绝绝对路径、非法分隔及越界访问 |
| 本地媒体服务被滥用 | 仅回环监听、随机会话标识、受控资源映射、只读、Origin/Host 策略；不使用开放的任意路径端点 |
| iframe 执行恶意脚本 | 独立 origin / 严格 sandbox / CSP，默认禁外网、弹窗、导航、下载及不必要权限；不授予宿主访问 |
| postMessage 伪造 | 核对来源窗口与可验证 origin/会话标识、消息 schema、频率；不提供任意调用代理 |
| 巨型资源与恶意包 | 资源大小、解析边界、解压上限、并发与超时；限制 GPU 资源 |
| 网络 Provider | 显式授权、协议/目标校验、禁止转为通用 SSRF/本地代理、下载大小限制 |
| 隐私 | 默认不上传歌曲信息、壁纸、路径或音频；诊断日志脱敏；遥测如有须主动同意 |
| 供应链 | 固定依赖版本、核对许可证、保留版权声明及上游来源、发布可复查构建产物 |

跨域隔离配置必须实测，尤其是 sandbox 不透明 origin 与消息握手的组合；不能只依靠随机端口或 URL 隐藏作为安全机制。

### 9.3 清理清单

背景卸载与 Mod 停止应清理：帧回调、订阅、计时器、文件监听器、异步扫描、视频解码、Object URL、iframe、WebGL 资源、临时服务器、缓存句柄及主题覆盖。重复调用清理函数不得抛错。取消的任务不得在卸载后修改宿主或重新创建资源。

## 10. 开发路线、任务与验收

勾选项表示已有实现与对应检查。每阶段的桌面验收按第 0 节记录的验证范围继续核对。

### M0 — 上游基线与最小可运行（阻塞后续工作）

- [x] M0.1 确认用户本地 Folia 版本、Folium 契约版本及目标清单。
- [x] M0.2 核对上游基线、复用文件、许可证和原有测试。
- [ ] M0.3 复用或创建最小背景 Mod，在播放页显示纯色或图片，验证启用、重载、卸载。
- [ ] M0.4 验证宿主文件授权、main RPC、预览、主题与播放状态的能力矩阵。
- [ ] M0.5 对代表性 WE Scene/Web/Video 完成隔离渲染技术验证。

退出条件：能在目标宿主运行最小 Mod，基础 WE 路径可演示，许可证及 API 风险已记录。无法验证 WE 实时渲染时不得宣称 P0 完成。

### M1 — v0.1 基础可用版本（P0）

- [ ] M1.1 提取统一资产模型、RendererRegistry、BackgroundController。
- [ ] M1.2 实现 WE Scene/Web/Video 与本地图片/视频/动图渲染、静态降级。
- [x] M1.3 实现本地/WE 扫描、索引、搜索、收藏及手动合集。
- [x] M1.4 实现手动选择、锁定、随机/顺序/切歌/定时轮换。
- [ ] M1.5 实现基础滤镜、交叉淡入、音频反馈、默认静音。
- [ ] M1.6 持久化、性能限额、安全回归、打包和使用说明。

退出条件：新用户安装后无需修改 Folia 本体即可导入、预览、播放、轮换多类素材；坏壁纸不导致音乐中断；重启恢复；卸载无残留渲染会话。

### M2 — v0.2 音乐视觉核心（P1）

- [x] M2.1 歌曲、专辑和歌手绑定与可解释规则引擎。
- [x] M2.2 视频进度同步、确定性轮换、历史及黑名单，已验证调度和同步算法。
- [x] M2.3 歌词局部遮罩、主题取色与用户主题优先级。
- [ ] M2.4 通用视觉效果链、预设与配置导入导出。
- [ ] M2.5 WE 自定义属性面板、快捷命令、增量扫描及诊断。

退出条件：用户能为歌曲保存场景，并在重新播放时自动恢复；背景与音乐同步、主题与可读性功能有可靠降级；规则冲突可解释。

### M3 — v0.3+ 高级背景系统（P2）

- [ ] 一个经过许可/API 核查的在线 Provider。
- [x] 智能合集、切图转场和氛围层。
- [x] 歌曲壁纸时间轴、内置 Shader 渲染及高级调色。
- [ ] 图层组合编辑与素材级实时渲染体验验收。
- [ ] 预览/导出能力改进，区分实时播放与导出支持矩阵。

### M4 — 实验功能（P3）

- [ ] 自动标签、语义搜索、相似壁纸。
- [ ] 音乐情绪及节拍结构驱动的视觉匹配。
- [ ] 主体检测、静态图深度估计与视差、AI 辅助创作。

阶段按依赖和验收推进，不给未经估算的人天或发布时间承诺。

## 11. 测试与发布

### 11.1 测试矩阵

| 测试 ID | 场景 | 预期 |
| --- | --- | --- |
| T-01 | 同一 WE 项目重复扫描 | 仅一个资源条目，元数据可更新 |
| T-02 | 空合集、全部失效、黑名单命中 | 确定性回退，无无限循环 |
| T-03 | 同歌名不同音源、不同版本歌曲 | 不错误复用绑定 |
| T-04 | 无重复随机与固定种子 | 一轮不重复；相同输入可复现 |
| T-05 | 快速连续切换 A→B→C，B 最晚完成 | 只显示 C；B 资源释放 |
| T-06 | 新背景初始化失败 | 保留旧背景或安全海报，音乐继续 |
| T-07 | 暂停、隐藏、静态预览 | 停止不必要动画；预览不启动实时引擎 |
| T-08 | seek、视频偏移、循环边界 | 正确对齐，不连续重复 seek |
| T-09 | 重启、文件移动、授权失效 | 配置恢复；失效项可定位和重新绑定 |
| T-10 | 路径穿越、符号链接、恶意包 | 拒绝越界与超限，宿主不崩溃 |
| T-11 | 恶意网页尝试 Node、IPC、跨源消息 | 无法越权访问宿主，非法消息被拒绝 |
| T-12 | 重载/禁用 Mod 多次 | 无重复注册、监听、计时器或服务器残留 |
| T-13 | 主题用户优先级、切歌和关闭 Mod | 用户主题不被覆盖；清除 Mod 的覆盖 |
| T-14 | OBS/导出、静态预览 | 在支持矩阵范围内正常；缺服务时安全降级 |
| T-15 | 多种真实 WE 项目/损坏资源 | 记录渲染成功、部分兼容、降级及错误原因 |
| T-16 | 1 万条索引及 100 次背景切换 | 达到拟定性能目标或记录偏差及原因 |

测试分为纯函数单元测试、主进程/渲染器集成测试、宿主 smoke 测试和人工视觉兼容性回归。已有测试须在迁移前运行并保留；测试素材使用自建或授权资源。建立 `kind × platform × hostVersion × context` 兼容矩阵，明确“实时 / 部分 / 静态 / 不支持”。

### 11.2 开发环境与发布流程

以 Folia 上游开发指南 [2–4] 为准。公开指南提供的源码开发路径包括 `npm install`、`npm run dev:electron`，并有 `npm run folium:new <name>` 和 `npm run folium:check <name>`。这些是 Folia 宿主仓库中的命令，实际当前 checkout 是否存在及参数须先核对；已有 Mod 不应被生成器覆盖。

独立项目用 `npm test` 运行测试，用 `npm run check` 调用相邻 Folia 源码校验器，用 `npm run build` 生成 ZIP，再由宿主模组面板导入。校验命令支持 Obsidian 符号链接入口。构建包包含入口、源码、vendor、预览和许可证。开发部署可选 `--mods-dir` 指定隔离目录，替换成功后仍保留旧目录备份。

发布门禁：

- [ ] 目标 Folia/Folium 版本已写明并实测。
- [x] 安装包包含许可证、第三方声明和复用来源。
- [ ] P0 验收和安全测试全部通过；未通过项显式列为限制，不冒称可用。
- [ ] README 提供安装、配置、常见错误、WE 兼容范围与卸载说明。
- [ ] CHANGELOG、版本号与发布包一致；按 Folium 官方市场规范提交。

## 12. 待决策事项与参考资料

### 12.1 开发前必须确认

| 待确认事项 | 建议默认决策 | 验证方式 |
| --- | --- | --- |
| 目标 Folium 主版本 | 优先兼容现有宿主契约 | 查看本地契约和运行时 |
| 上游复用范围 | 复用已验证的 WE 渲染、隔离与降级；渐进拆分 | 源码 diff、许可证、测试基线 |
| WE 支持平台 | Windows 优先；其他平台按实测开放，不假设已兼容 | 安装环境与资源访问测试 |
| 背景注册 ID 与迁移 | 使用独立 ID，避免与现有 Mod 冲突 | 并存测试、迁移文档 |
| 资源库持久化 | 单写者 JSON 首版 | 大库基准及崩溃恢复 |
| 导出与歌词时钟 | 先承诺静态或已验证的基础渲染 | 逐上下文测试 |
| 在线源与 AI | 后置、显式授权 | API 条款、安全与成本评估 |

### 12.2 参考资料

以下为 2026-12-06 本次设计使用的公开资料；`main` 分支会变化，实现前应将实际使用的 commit、版本与本地验证结果补入本节。

1. Folium API 参考：https://github.com/chthollyphile/folia-major/blob/main/docs/folium/api.md
2. Folium 开发与贡献指南：https://github.com/chthollyphile/folia-major/blob/main/docs/folium/contributing.md
3. Folium 规范：https://github.com/chthollyphile/folia-major/blob/main/mods/README.md
4. Folium Quickstart：https://github.com/chthollyphile/folia-major/blob/main/docs/folium/quickstart.md
5. folia-wallpaper-engine：https://github.com/zaixiaxingzhang/folia-wallpaper-engine
6. WebWallGL：https://github.com/oneincase/webwallgl
7. dsh-wallpaper-engine 实现说明：https://github.com/elysia395/dsh-wallpaper-engine/blob/main/docs/HOW-IT-WORKS.md
8. Wallpaper Engine 开发文档：https://docs.wallpaperengine.io/

---

后续调整产品范围或宿主接口时，同步更新对应 ADR、验收条目与第 0 节兼容矩阵。
