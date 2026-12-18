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

### 中英双语报错
- 错误框同时给出中文说明与原始英文消息，便于对照日志与检索；未收录的原生/第三方诊断只显示原文。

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

## ⚠️ 注意事项（FAQ）

### 什么样的插件可以被安装？

一个 GitHub 仓库要能通过本管理器安装，它必须是一个 **DSH 插件包（bundle）**，即满足：

1. **公开仓库**（私有仓库无法读取，本管理器不接收 PAT）。
2. 仓库根目录（或所选子目录）有 `package.json`，其中声明：
   - `dsh.bundle.patch`：一个或一组相对于包根的 cordis patch 文件路径（如 `./cordis.patch.yml`）。**没有这个字段就不是 DSH 插件**，预检直接报 `NOT_A_BUNDLE`。
   - `name` / `version`（语义化版本）。
   - `engines.dsh`：与当前 DSH 版本兼容的声明范围（不满足时默认拒绝，除非勾选「无视 DSH 兼容性」并承担风险）。
3. （Git 源码安装时）依赖可以被隔离环境解析（预检会做依赖探测）；`main`/`exports` 指向的构建产物若被 .gitignore 排除，会收到「仓库未包含构建产物」警告。

**不能安装的**：官方内置插件（本列表不显示也不可操作）、管理器自身（走「自更新」按钮）、非插件类仓库（库 / 工具 / 普通 npm 包）、需要私有凭据的仓库、声明平台不匹配当前系统的 bundle（`PLATFORM_UNSUPPORTED`）。

### 为什么「GitHub 仓库」页签装不了某些插件，而「npm 包」页签可以？

GitHub 页签要求仓库是 **DSH bundle**（见上）。纯 npm 包（没有 `dsh.bundle` 声明）请切到「npm 包」页签安装。反之，只有 GitHub 来源的插件用 npm 页签也找不到，各走各的通道。

### GitHub API 频率限制（GITHUB_RATE_LIMITED）——为什么配了国内源还是没用？

两个原因叠加：

1. **Git / 下载模板 ≠ API 模板**。国内源的「加速前缀」和「Git / 下载模板」只翻译 `git fetch` 和 release 资产下载；**GitHub API（识别仓库、读 package.json、列分支标签发布）默认直连 api.github.com，除非你显式设置了「API 模板」**（高级模板里的 *GitHub API template*，如 `https://gh-proxy.com/{url}`）。不设 API 模板，API 请求永远吃本机出口 IP 的匿名配额。
2. **匿名配额极小**：未认证的 api.github.com 每 IP 每小时只有 **60 次**，一次「识别 + 预检」就要消耗 5–10 次（仓库信息、commit、分支 / 标签 / 发布列表、package.json），很容易打满。

应对：
- 在国内源的高级模板里填 **API 模板**（实测 `https://gh-proxy.com/{url}` 独立配额 5000 次/小时，Contents / commits 端点均正常）；
- 错误信息里带 `retry after <UTC 时间>`，等配额重置后再试；
- 减少重复「识别选项」操作（已装插件的更新优先走保存的来源记录）；
- 本管理器带 ETag 缓存（304 响应不消耗配额）。

### 安装 / 更新失败，报错码怎么看？

界面错误框的「错误码」字段对应如下常见值：

| 错误码 | 含义与处理 |
| --- | --- |
| `NOT_A_BUNDLE` | 仓库没有 `dsh.bundle.patch` 声明，不是 DSH 插件，换 npm 包页签或换仓库 |
| `GITHUB_RATE_LIMITED` | API 配额耗尽，见上一条 |
| `REPOSITORY_NOT_FOUND_OR_ACCESS_DENIED` | 仓库不存在或不是公开仓库（私有仓库无法支持） |
| `ALREADY_INSTALLED` | 同名插件或同仓库来源已安装，先卸载或改用「更新」 |
| `INCOMPATIBLE_DSH` | `engines.dsh` 不满足；确认插件可信后勾选「无视 DSH 兼容性」 |
| `PLATFORM_UNSUPPORTED` | bundle 声明的平台列表不含当前系统 |
| `BUILD_APPROVAL_REQUIRED` | 有待批准的构建脚本；勾选「批准这些构建脚本并重试」（只对可信插件） |
| `UPDATE_NOT_ELIGIBLE` | 该插件不可通过此管理器更新：官方插件、只读插件、或候选包名与已装包名完全无关（scoped 形式差异 `@scope/name` vs `name` 是允许的） |
| `UPDATE_UNAVAILABLE` | 该来源没有比当前版本更新的目标（指定版本重装可绕过） |
| `CONFIRMATION_EXPIRED` / `CONFIRMATION_USED` / `CONFIRMATION_STATE_CHANGED` | 确认令牌过期 / 已用 / 插件状态已变化，重新发起一次即可 |
| `NETWORK_FAILED` / `STAGING_FAILED` | 网络不通或 Git 预检失败，检查国内源配置与网络 |
| `HOST_RELOADED` | 插件刚被重载，刷新页面重试 |

### 管理器自更新有什么要注意的？

- 自更新只从管理器自己的 GitHub Release 读取 `dsh-github-plugin-manager-<版本>.tgz` 资产。
- 确认后会**先删除当前安装再装新版**；安装失败时，若旧来源是 http(s) 地址会尽力回滚。
- **更新完成后必须重启 DeepSeek Harness**，新版本才会真正加载（界面提示会明确要求重启）。

### scoped 包名（`@scope/name`）有什么讲究？

- 从 GitHub 仓库安装时，装出来的名字以仓库 `package.json` 声明为准。
- 已装 `@scope/name` 的插件更新到声明 `name` 的仓库（去 scope 后尾段一致）是允许的：确认后旧包被删除、按仓库声明的名字安装，来源记录同步改名。完全不同的包名会被拒绝（防止装错插件）。
- Git 回退时若 npm 包的 `gitHead` 是旧的发布提交（作者常见疏漏），只要仓库与版本都对得上，会照常采用 npm 包并附说明。

### 官方插件为什么不在列表里？

官方插件和管理器自身不属于第三方列表；官方插件的更新由 DSH 自身的插件管理页负责。

## 📖 文档

完整的功能说明、安全边界、错误码表见 [docs/DETAIL.md](./docs/DETAIL.md)。

## License

[MIT](./LICENSE)
