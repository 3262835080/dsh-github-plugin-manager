# dsh-github-plugin-manager

[![DSH](https://img.shields.io/badge/DeepSeek%20Harness-0.3.0--rc.2-24324a)](https://github.com/deepseek-ai/deepseek-harness)
[![Node](https://img.shields.io/badge/node-%3E%3D24-3c873a)](https://nodejs.org)
[![License](https://img.shields.io/badge/license-MIT-blue)](./LICENSE)

面向 **DeepSeek Harness** 的 GitHub 插件管理组合包：管理已安装第三方插件的 GitHub 来源与更新（原生更新或 GitHub 来源更新），并可从公开 GitHub 仓库安装插件。

> 适用版本：DSH `0.3.0-rc.2` ｜ Host 入口 `index.js` ｜ 管理界面位于 Plugins 页「GitHub 管理」页签及第三方插件详情页「GitHub 来源」块。

## ✨ 功能

### 安装
- **从 GitHub 安装**：输入公开仓库 URL，支持分支 / 标签 / 发布 / commit / 子目录五种定位方式，可选「无视 DSH 兼容性」。
- **三层安装来源自动择优**：
  1. Release 提供 `*.tgz` 安装包资产 → 直接安装发行版（跳过 Git fetch 与依赖探测）；
  2. 所选 commit 的 npm 包通过五项校验（版本一致、`repository` 指回当前仓库、`gitHead` 匹配、`dsh.bundle`、DSH 兼容性 / 平台）→ 安装 npm 包并保留 GitHub 来源记录；
  3. 否则回退固定 commit 的 Git 源码，并把回退原因写入预检警告（含「仓库缺少构建产物」提示）。
- **国内源加速**：Git fetch / Release 下载 / GitHub API 均可按已启用国内镜像翻译并逐个探测，失败自动回退官方源。

### 更新
- **更新目标双模式**：GitHub 来源模式（输入仓库 URL + 分支/标签/发布/commit + 子目录 + 发行版或源码）或 npm 源模式（版本列表选择）。
- 更新计划按「用户指定 URL → 保存的来源记录 → 原生 Registry/Git → 包元数据推断」顺序尝试候选。
- GitHub 来源更新失败自动回滚：删除目标后重装原有来源并核对版本。

### 来源管理
- 来源补录 / 更改：只通过 Contents API 读取 `package.json` 与补丁文件，不克隆仓库、不执行仓库代码。
- 来源记录含 selector、commit、子目录、验证方式，供后续更新使用。

### npm 源管理
- 新增「npm 源」页签：增删改、启停、↑↓ 排序（默认 npm 官方 + npmmirror）。
- npm 元数据查询按启用顺序尝试；npm 包安装将解析出的源传给宿主 `installBundle`。

### 管理器自更新
- 工具栏「自更新」按钮：读取本管理器 GitHub 仓库的最新发布，自动选择 `dsh-github-plugin-manager-<版本>.tgz` 资产，经国内源探测下载，一次确认后替换自身；失败尽力回滚旧版。更新后需重启 DSH 加载。

### 下载速度与进度
- Git `--progress` 输出解析实时速率；宿主 pnpm 安装 / 更新期间采样 pnpm store 字节增长估算速度。
- 分步骤进度条、百分比、实时日志、宿主完整日志路径。

### 安全边界
- 固定完整 40 位 commit；预检在私有临时目录进行，全程不执行仓库代码。
- 安装 / 补录 / 更新均需一次性确认令牌 + 操作审计；构建脚本需用户显式批准。
- 仅支持公开仓库；不接收 PAT。

## 📦 安装

### 方式一：npm 包
```bash
dsh plugin install dsh-github-plugin-manager
# 或本地 tgz
dsh plugin install ./dsh-github-plugin-manager-0.1.0.tgz
```

### 方式二：Git 源码
```bash
dsh plugin install https://github.com/3262835080/dsh-github-plugin-manager
```

## 🚀 使用

1. 启用插件后进入 **Plugins 页 →「GitHub 管理」页签**。
2. 点「从 GitHub 安装」，粘贴仓库 URL（如 `https://github.com/owner/dsh-plugin`），识别后选择分支 / 标签 / 发布，确认预检即可安装。
3. 任意第三方插件详情页的「GitHub 来源」块可补录来源、执行更新。
4. 「国内源」「npm 源」「日志」页签管理镜像、npm registry 与操作日志。

## 🧩 结构

```
index.js            # Host 入口：注册 RPC、订阅 plugin-manager 事件
client.js           # Web 客户端：GitHub 管理 / 来源详情界面
src/
  controller.js     # 安装/更新/补录编排，确认令牌与审计
  store.js          # 存储域：来源记录 / 操作 / 国内源 / npm 源
  staging.js        # Git 预检、临时目录 staging、GitHub 目标校验
  github-client.js  # GitHub REST 客户端（含 API 镜像）
  registry.js       # npm packument 拉取与版本选择
  npm-registries.js # npm 源 URL 校验与记录
  mirrors.js        # 国内源 URL 翻译模板
  speed.js          # 下载速度解析与 pnpm store 采样
  progress.js       # 进度 / 日志跟踪
  rpc.js            # 认证 RPC 路由
  ...
locale/             # en / zh 文案
docs/DETAIL.md      # 完整使用说明、边界与错误码
```

## 📖 文档

完整的功能说明、安全边界、错误码表见 [docs/DETAIL.md](./docs/DETAIL.md)。

## License

[MIT](./LICENSE)
