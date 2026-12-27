# 黑曜棱镜 · Prism Optical for DSH (`dsh-obsidian-prism`)

**为 DeepSeek Harness (DSH `0.2.x` / `0.3.x` / `0.4.0-rc.1+`) 打造的光学 UI、WebGL2 物理上下文药水瓶与动效主题套件（Obsidian Prism 社区开源移植版）**

简体中文（当前） | [English](./README.en.md) | [最新发行版 `v1.0.21`](https://github.com/Lumid0uce/dsh-obsidian-prism/releases/tag/v1.0.21) | [更新日志](./CHANGELOG.md) | [路线图](./docs/ROADMAP.md)

> **开源声明与非官方提示**
> 本项目是基于 [RMvdesi/obsidian-prism](https://github.com/RMvdesi/obsidian-prism) 视觉语言与设计体系打造的 **DeepSeek Harness (DSH) 社区独立移植版**，整体采用 **GNU GPL-3.0-only** 开源协议，完整保留全部上游署名与声明（详见 [`NOTICE`](./NOTICE) 与 [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md)）。本项目与 RMvdesi、DeepSeek 或 Google LLC 无隶属或背书关系。

---

## 核心特性一览（`v1.0.21`）

### 1. 四套光学主题、全站克制换肤与 Prism Dock v3 控制中心
- **四套深浅光学主题（自动跟随 DSH 明暗模式）**：**Obsidian 深空**、**Alabaster 暖岩**、**白昼冷晶**、**暖白画册**，外加 **跟随宿主（`host`）** 模式一键让位给其他主题包；内置本地 4 主题画廊（无远程 DLC 下载）。
- **DSH `0.3.x` / `0.4.0-rc.1+` 原生语义换肤**：针对侧栏活跃光刃（`[data-row-key]`）、思考/步骤卡（`[data-step-process]` / `[data-turn-process]`）、工具调用卡（`[data-tool]`）、权限审批卡（`[data-approval-key]`）、原生会话面板（`[data-session-panel]`，保留 2px 滚动条安全槽）及代码块/表格提供克制毛玻璃与细线质感；支持 5 档工业强调色、3 档圆角、3 种用户消息气泡（`经典` / `棱镜流光` / `极光柔晕`）、正文/代码字体同步（兼容 DSH `0.4.0` `--dsw-font-family` / `--ds-font-family-code`，默认 `inherit` 不干扰原生字体设置）与中文阅读韵律优化。
- **Prism Dock v3 双栏控制中心（`Ctrl+Alt+O`）**：基于 Shadow-DOM 隔离的瑞士光学工作台，左侧 6 分区导航（`外观光学` / `壁纸工坊` / `动效与流光` / `工作台交互` / `桌宠与遥测` / `系统与兼容`），支持 `/` 搜索、`1–6` 切页、改键撤销、靠右拖宽、实时光学标本预览、自定义 CSS 热编辑器、多插件冲突诊断与配置 JSON 导入/导出。

### 2. Antigravity 1:1 右上角顶栏与「概览」浮卡
- **统一风格右上角顶栏**：完整显示全部 DSH 原生与第三方插件按钮（无隐藏折叠），统一 `28×28` / `7px` 圆角与 `14px` 细线图标风格，并在右侧整齐顺排 **`[≡]` 概览开关 · `☾/☀` 原生明暗切换（直连 DSH `theme.setTheme`）· `△` Prism 控制中心 · `[◨]` 原生右侧栏**（可在 `Ctrl+Alt+O → 工作台` 无损开关）。
- **Antigravity 1:1「概览」浮卡**：采用与 DSH Layer-1 一致的克制半透毛玻璃材质（外部玻璃引擎自动去重，任意色板下自动协调昔涟主题），顶部提供 **审查 / 文件 / 终端 / 浏览器（直连 DSH `0.4.0` 原生 `browser` 侧栏标签）/ 插件 `>`**；**子智能体 / 后台任务 / 产物** 在数量为 `0` 时自动隐藏、有条目时自动展开，支持原生预览、按需 Git Diff 与查看全部筛选。
- **智能共处避让**：自动适配 DSH `0.3.x / 0.4.0` 原生会话面板（`[data-session-panel]`），同时开启时自动排在其正下方绝不重叠；展开右侧栏（`[data-sidebar-right-open]`）或窄屏（`< 960px`）时自动退让。

### 3. 1:1 WebGL2 物理上下文药水瓶与紧凑会话遥测 HUD
- **直接绑定 DSH 底部统计栏（`[data-composer-dock]`）**：外覆烟熏玻璃光学胶囊，左键点击底部任意统计项弹出统一紧凑横卡；按住 **`Shift + 左键`** 随时直通 DSH 原生弹窗。
- **左侧贯通式 WebGL2 `#version 300 es` 物理药水瓶**：`94×204` 硼硅玻璃管、3D 椭圆液面、3 倍频 FBM 电离等离子体、24 节点浅水波 + 重力摆、上升气泡与滴落水珠、动态激光 Token 刻度尺；支持戳瓶/拖拽标题栏晃动，静止自动 `0fps` 休眠，无 WebGL2 自动 2D 降级。
- **右侧紧凑瑞士仪表盘**：
  - 顶部单行标题 + 试管/长条切换 + 一键 **`✦ 压缩`（`/compact`）**（不覆盖已有草稿，自动校对会话 ID）。
  - 当前活跃模型标识 + 3 段上下文构成条（`系统 / 消息 / 工具`，区分 85% 容量线与个人提醒线，悬停高亮对应液层）。
  - **三列指标卡**：**速度**（`tok/s` + 轮步）、**延迟**（DSH `sessionStats` 真实 `TTFT` + 模型/工具耗时）、**缓存**（点击在「会话平均 / 最近单次」命中率间切换）。
  - 底部 **会话用量** 双进度条 + **`[ 本会话 | 全部 ]`** 分段切换，支持 `全部 / 30 天 / 7 天 / 今天` 聚合统计、筛选归一与 JSON / CSV 导出。

### 4. 统一模型选择器与 9 套品牌专属 120fps 推理滑块
- **单层烟熏玻璃模型面板**：原生适配 DSH `0.3.x / 0.4.0` `[data-model-menu]`，初始未选模型或当前模型缺失时自动交由 DSH 原生选择器处理；内置多词模糊搜索、滚轮横向滚动供应商胶囊、品牌 SVG 图标与自动视口避让。
- **9 套模型家族专属推理滑块**（按模型名称优先识别，兼容中转站/聚合分组，纯 GPU 对向平移剪裁）：**Gemini**、**Claude**、**DeepSeek**、**Xiaomi / MiMo**、**Qwen**、**OpenAI / GPT**、**Kimi**、**GLM 智谱**、**其他模型**；自动检测并退让 `dsh-codex-effort-slider`。

### 5. 壁纸工坊 v2（5 区 Mica 取色、12 图本地库与沉浸鉴赏）
- 支持静态图（`JPG / PNG / WebP / GIF / AVIF`）与动态视频（`MP4 / WebM`），内置 **12 项 IndexedDB 本地缩略图库**（去重校验大小写不敏感）与宿主只读 HTTP Range 路由（`/api/dsh-obsidian-prism/wallpapers`，匿名访问 + 防目录穿越 + 流错误自动回收）。
- **L1 5-Zone Mica 自动取色**：`30×17` 离屏采样实时浸染侧栏/输入框/胶囊，切换 DSH 明暗模式自动重采样，窗口失焦自动 `0fps` 暂停视频，检测到 `dsh-plugin-wallpaper-engine` 自动退让。
- **一键壁纸鉴赏模式（`Alt + Shift + W`）**：隐藏前景界面纯净赏图，按 `Esc` 或点击任意处秒回。

### 6. 划词批注篮、对话右键菜单、Omni 预览与 2× HiDPI 分享卡片
- **划词批注篮**：在对话正文中划选任意文本即可收集多条带编号（`①②③…`）修改批注，一键整理为修订指令填入输入框，自动避让右侧栏与桌面宠物。
- **增强对话右键菜单**：提供复制选区、复制代码块、复制全文、加入批注、快速引用与 **导出 2× HiDPI PNG 分享卡片**（纯 Canvas 2D 渲染，黑曜石 / 暖岩 / 瓷白三套主题；按住 **`Shift + 右键`** 保留系统原版菜单）。
- **工作台效率工具**：Omni 本地文件原生预览（支持文本/图片/音视频/PDF，超 200 MiB 自动交回宿主，拦截敏感路径与目录穿越）、非 Git 行内 Diff 预览、Side Stage 行级批注。

### 7. 丝绒流式渐显、防丢守卫与通用多插件防冲突引擎
- **丝绒流式与阅读增强**：`CSS.highlights` 五级水墨渐显（严格限定在活跃流式区域）、思考折叠体丝滑展开、长代码块（`>= 48` 行）横幅内稳态一键折叠、平滑光学光标（自动按滚动容器裁剪不越界）。
- **实用守卫**：跨重启草稿自动保存、上下文阈值提醒胶囊（动态锚定多行输入框上方不遮挡）、中键丝滑滚屏、低电量自动省电（壁纸视频/波纹/棱镜边缘光/桌宠协同降耗）、全站观察器按需零空转与重复挂载卸载零泄漏压测门禁。
- **通用多插件共存**：
  - 零全局顶层声明，原生兼容 DSH `0.3.x / 0.4.0` `MainScriptRealm` 与 `dsh-unlag` 热重建。
  - 自动识别并智能共存：**`dsh-theme-cyrene`（昔涟印象）**、**`@michengai/dsh-codex-ui`**、**`dsh-plugin-wallpaper-engine`**、**`dsh-codex-effort-slider`**、**`dsh-pet`**、**`dsh-better-sidebar`**、**`dsh-motion`**、**`dsh-unlag`**、**`dsh-context`** 及未知第三方主题。

> **设计克制与技术红线**：
> - 元素周期表模型选择器与底部彩虹地平线极光条已按视觉克制原则永久裁剪。
> - 零外部运行时依赖、零 `:has()` 选择器、零原始 HTML 注入，所有样式严格限定在 `html[data-dsh-prism="on"]` 下，关闭即 100% 无损还原。

---

## 安装与本地开发

### 1. 安装到 DSH Desktop（推荐）

- **方式 A：直接从 GitHub 发行版安装包安装（`v1.0.21`）**
  在 DSH 插件管理中填入发行版直装链接，或运行：
  ```bash
  dsh plugin --profile desktop add https://github.com/Lumid0uce/dsh-obsidian-prism/releases/download/v1.0.21/dsh-obsidian-prism-1.0.21.tgz
  ```
- **方式 B：从 GitHub 仓库或本地目录安装**
  ```bash
  # 直接从 GitHub 安装最新 main
  dsh plugin --profile desktop add github:Lumid0uce/dsh-obsidian-prism

  # 或本地克隆后软链调试
  dsh plugin --profile desktop add <你的本地路径>/dsh-obsidian-prism
  ```

### 2. 构建与自动化验收（需要 Node.js >= 20）

```bash
npm run verify
```

运行 `scripts/build.mjs` 生成零依赖 `index.js` / `client.js` 并执行全部 **209 项**自动化回归测试（涵盖 DSH `0.4.0-rc.1` 契约、CSS 零 `:has()` / 零未定义变量、MainScriptRealm 与昔涟同域加载、WebGL2 物理水瓶、9 套品牌滑块、多插件冲突守卫与重复挂载卸载零泄漏压测）。

修改本地源码并构建后，在 DSH 内按 `Ctrl+R` 即可热重载客户端；需要替换宿主端 Cordis 路由时，打开 Prism Dock → **系统** → **热重载 DSH 插件**（或点 `dsh-unlag` 刷新）。

---

## 常用快捷键

- **`Ctrl + Alt + O`**：打开 / 收起 **Prism Dock v3 控制中心**（也可直接点右上角 **`△`** 图标）
- **`Ctrl + Alt + Shift + X`**：一键无损开关黑曜棱镜（与昔涟 `Ctrl + Alt + X` 错开；支持 URL 参数 `?prism=off` 应急关闭）
- **`Alt + Shift + W`**：进入 / 退出 **壁纸纯净鉴赏模式**（`Esc` 退出）
- **`Shift + 左键点击底部统计栏`**：直通 DSH 原生会话统计/上下文弹窗
- **`Shift + 右键点击对话区`**：打开系统原版右键菜单
- 也可在 DSH **设置 → 通用 → 显示** 中直接开关主题、切换色板或打开 Prism 控制面板。

---

## 开源协议

本项目遵循 **GNU General Public License v3.0 (`GPL-3.0-only`)**。任何二次修改或再分发须保持 GPL-3.0 开源并完整保留 [`LICENSE`](./LICENSE)、[`NOTICE`](./NOTICE) 与 [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md)。
