# dsh-github-plugin-manager

面向 DeepSeek Harness `0.3.0-rc.2` 的 GitHub 插件管理组合包。

当前提供来源记录、公开 GitHub 仓库预检、安装编排、任意已安装第三方插件的来源管理和更新（原生更新或 GitHub 来源更新）。完整的使用说明、边界和错误码见交付文档。

- 包名：`dsh-github-plugin-manager`
- 显示名：GitHub 插件管理 / GitHub plugin manager
- Host 入口：`index.js`
- 认证操作入口：`POST /api/github-plugin-manager/rpc`
- 管理界面：Plugins 页的“GitHub 管理”页签，以及第三方插件详情页的“GitHub 来源”块。
- 仅支持公开 GitHub 仓库；不接收 PAT，预检不执行不可信仓库代码。
