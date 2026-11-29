# MSA Space · 探月校园 3D 导览

An immersive 3D tour, wayfinding, and collaborative wall-curation site for the Moonshot Academy FF-01 campus. Visitors
(families, guests) walk the campus in first person, search any public space, follow arrows on the floor or let the guide
walk them there, take a guided tour, or look down on the whole floor from above. Works with mouse and keyboard and on
phones.

It runs entirely in the browser (static files, no backend).

## What it does

| Feature | How |
| --- | --- |
| Free walking | WASD / arrows + mouse (desktop, click to lock the pointer, Esc to release); left-half drag to walk and right-half drag to look (touch) |
| Directory and search | 90+ public spaces by number, name, English name or category with live distance estimates; equipment rooms, the security room, medical isolation, counselling and unverified spaces are never listed and show as 非开放区域 on signs |
| Wayfinding | A* over a walkable grid derived offline from the campus collision geometry; routes prefer open corridor floor and avoid cutting through rooms; animated arrows on the floor, a beacon at the destination (auto-hides up close), distance and walking time |
| Walk me there | Autopilot steers the same physics controller a visitor uses (same doors and collisions); any manual input takes over |
| Guided tour | Ten clickable stops from the south entrance (`src/config/tour.ts`), step by step or fully automatic |
| Bird's-eye view | Roof and ceilings lifted off; drag to orbit, wheel/pinch to zoom, tap a space for its card |
| Maps | North-up circular dock map that follows the visitor, full-floor blueprint map with highlights (tap a space) |
| Deep links | `?to=S407` opens on a space, ready to navigate (for QR codes on site) |
| Developer Mode (Wall Textures) | Enter from the home welcome card; click any of the 3,542 wall faces in 3D to upload images (Cover / Fill / Tile + horizontal flip), saved into `public/assets/custom-walls/` and automatically synced to GitHub |

## Develop

```bash
git clone https://github.com/lloyd-c137/MSA-Space.git
cd MSA-Space
npm install
npm run dev          # http://localhost:5173
npm run check        # typecheck + lint + unit tests
npm run build        # static site in dist/
npm run derive:nav   # rebuild public/assets/campus/derived/nav.* after world or room changes
```

Node ≥ 22.23 (see `.nvmrc`).

## 团队协作：开发者模式墙面贴图与 GitHub 自动同步

团队成员可以并行认领不同区域，直接在本地 3D 校园里给任意墙面贴图并自动同步到 GitHub：

1. **本地启动**：克隆仓库并运行 `npm install && npm run dev`，浏览器打开 `http://localhost:5173/`。
2. **进入开发者模式**：在首页欢迎卡片点击 **「开发者模式 · 点击校园内任意墙面上传与管理贴图」**。
3. **点击墙面并上传**：
   - 在 3D 场景中悬停即可高亮墙面，左键点击选中；
   - 点击或拖入图片（PNG / JPG / WebP，前端自动压缩为 WebP、最大边 1600px）；
   - 选择 **等比裁切 / 铺满拉伸 / 平铺重复** 与 **水平镜像**，实时预览效果。
4. **自动同步到 GitHub**：
   - 贴图会写入 `public/assets/custom-walls/images/`（内容哈希命名）与 `public/assets/custom-walls/walls/<wallId>.json`（**一面墙一个独立文件，多人同时编辑不同墙零 Git 冲突**），并自动聚合 `index.json`。
   - 开发者面板顶部默认开启 **「贴图后自动同步到 GitHub」**（3 秒防抖），同步时仅暂存 `public/assets/custom-walls/`，绝不误提交代码文件。
   - 支持切换 **「直推主分支」** 或 **「PR 审核分支」**（推送至 `walls/<user>-<date>` 并生成一键创建 PR 链接），也可随时点击 **「拉取最新」** 热更新其他成员刚上传的墙面贴图。

> **隐私要求**：上传前请确认照片中不包含可识别的师生人脸、个人隐私信息或未公开设备间内容（见 `AGENTS.md`）。

## Relationship to the game

The campus world, physics, walking controller and their tests come from the game repository
[`lloyd-c137/moonshot-csgo`](https://github.com/lloyd-c137/moonshot-csgo) (copied at `f2369f5`, 2026-11-25). The
game is not modified by this project and this project does not depend on it at build or run time. `UPSTREAM.json`
records every copied file and its hash; `node tools/upstreamDiff.ts <path to moonshot-csgo>` lists what changed on
either side so fixes can be carried over by hand. See `AGENTS.md`.

New here: `src/main.ts`, `src/config/tour.ts`, `src/dev/`, `src/nav/`, `src/tour/`, `src/ui/shell.ts`,
`src/ui/mapView.ts`, `src/ui/icons.ts`, `src/ui/tokens.css`, `src/ui/style.css`, `tools/deriveNavCli.ts`,
`tools/gitWallSync.ts`, `tools/devWallSyncPlugin.mjs`, `tools/upstreamDiff.ts`, `test/wayfinding.test.js`,
`test/dev-walls.test.js`.

## Status and limits

- One floor only (FF-01). Other floors need their own model and room data.
- The 3D campus is inferred from drawings (`SOURCE_DERIVED_3D_UNVERIFIED`): sizes, furniture and some room uses are
  illustrative, not surveyed. The site says so on the welcome screen and in help.
- Room descriptions are generic placeholders per room type until the school supplies its own copy.
- Before a public deployment: the shipped `rooms.json` and the bundled naming table still contain the names of the
  hidden spaces (the UI never shows them); produce redacted copies for the public build. Review wall photos
  (`public/assets/campus/murals` and `public/assets/custom-walls/images`) for people and personal details.

## AI Agent 一键协作提示词（复制发给你的 Agent）

团队新成员无需手动配置环境，只需将下方提示词完整复制并发送给自己的 AI Agent（Antigravity / Cursor / Claude Code / Codex 等），即可全自动完成拉取部署、墙面贴图教学与 GitHub 同步推进：

````markdown
你现在是「MSA Space（探月校园 3D 导览）」项目的本地部署与协作向导。请用友好、简洁的中文全程主动引导我完成环境准备、本地部署、3D 墙面贴图制作以及自动同步到 GitHub 的全部流程。

### 项目信息
- GitHub 仓库：`https://github.com/lloyd-c137/MSA-Space.git`
- 本地开发地址：`http://localhost:5173/`
- 运行要求：Node ≥ 22.23（参见 `.nvmrc`），已配置 Git 与 GitHub 推送权限
- 隐私红线（必须提醒我遵守）：所有上传的墙面照片**不得包含可识别的师生人脸、个人隐私信息或未公开设备间内容**

### 请按以下 5 个阶段主动推进，每完成一步向我汇报并引导下一步：

#### 阶段 1：环境与 Git 权限自检
1. 检查本机 `node -v`、`npm -v`、`git --version`。如果 Node 版本低于 22.23，请直接帮我切换（如 `nvm use`）或给出明确安装命令。
2. 检查 `git config user.name`、`git config user.email` 以及 GitHub 认证状态（如 `gh auth status` 或测试 `git ls-remote https://github.com/lloyd-c137/MSA-Space.git`）。如果未配置，用最简单的步骤引导我完成配置。

#### 阶段 2：全自动拉取、安装与启动
1. 如果当前目录还不是 `MSA-Space` 仓库，请自动 `git clone https://github.com/lloyd-c137/MSA-Space.git` 并进入目录；如果已经在仓库中，先执行 `git pull --rebase origin main` 拉取团队最新进度。
2. 自动运行 `npm install` 安装依赖。
3. 自动在后台启动 `npm run dev`，确认服务在 `http://localhost:5173/` 就绪后，把链接发给我让我打开（如果支持浏览器预览也可直接帮我打开）。

#### 阶段 3：认领区域与操作教学
1. 询问我本次负责哪个区域或哪些房间的墙面（例如：南入口、图书馆 S407、创客空间 M103、一小步空间 M104、餐厅 A114、走廊等），帮我记下待办清单。
2. 用 3 句话教我怎么操作：
   - 打开 `http://localhost:5173/`，在首页卡片直接点击底部的 **「开发者模式」** 按钮；
   - 用 `W A S D` 走到负责的房间（也可以点底部「搜索」或「全图」瞬移过去），鼠标悬停墙面会亮橙色，左键点击即可选中；
   - 在左侧面板拖入/上传图片（PNG/JPG/WebP），按需调整 **等比裁切 / 铺满拉伸 / 平铺重复** 与 **水平镜像**。
3. 提醒我上传前确认图片不含人脸与个人隐私，并确认左侧面板顶部的 **「贴图后自动同步到 GitHub」** 已开启（若团队要求审核则切换为「PR 审核分支」）。

#### 阶段 4：同步核验与问题排查
1. 每当我告诉你「贴好了一批墙」或遇到同步报错时：
   - 检查 `git status` 和 `public/assets/custom-walls/walls/` 下的新增文件，确认只有贴图资产变更、没有误改代码；
   - 检查是否已成功推送到 GitHub（如果自动同步因网络或权限失败，帮我排查并执行同步；若多人改了同一面墙发生冲突，帮我安全解决并重新聚合 `index.json`）；
   - 如果采用 PR 模式，把生成的 GitHub PR 链接直接发给我。

#### 阶段 5：阶段收尾与进度推进
1. 帮我核对认领清单里还剩哪些房间/墙面没贴，提醒我点一下面板里的 **「拉取最新」** 看看其他队友刚同步的效果。
2. 全部完成后，帮我运行一次 `npm run check` 确认项目状态健康，并总结我本次一共上传了多少面墙、对应的墙面 ID 和提交记录，方便我在团队群里同步进度。

现在请直接从【阶段 1】开始执行！
````
