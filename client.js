window.__ModuleLoader__.load({
  id: 'dsh-github-plugin-manager',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useCallback, useEffect, useMemo, useState } = React;

    const NS = 'dsh-github-plugin-manager';
    const RPC_PATH = '/api/github-plugin-manager/rpc';
    const SELF_NAME = 'dsh-github-plugin-manager';
    const OPERATIONS_LIMIT = 200;

    const dictionaries = {
      en: {
        'tab.title': 'GitHub manager',
        'tab.intro': 'Manage installed third-party plugins: install from GitHub, set or change their GitHub source, and update through native or GitHub source channels.',
        'tab.empty.title': 'No third-party plugins',
        'tab.empty.body': 'Install a plugin from GitHub or refresh the list. Official plugins and this manager are excluded.',
        'tab.listLabel': 'Third-party plugins',
        'button.refresh': 'Refresh',
        'button.retry': 'Retry',
        'button.open': 'Open plugin',
        'common.loading': 'Loading…',
        'common.refreshing': 'Refreshing…',
        'common.readOnly': 'Read-only',
        'common.unknown': 'Unknown',
        'common.yes': 'Yes',
        'common.no': 'No',
        'error.title': 'Could not load GitHub manager data',
        'error.code': 'Error code',
        'error.message': 'Message',
        'error.message.zh': 'Chinese message',
        'summary.label': 'Summary',
        'summary.thirdParty': 'Third-party bundles',
        'summary.githubSource': 'Native GitHub source',
        'summary.sourceRecords': 'Source records',
        'summary.needingBackfill': 'Needing backfill',
        'summary.updateEligible': 'Native-update eligible',
        'row.enabled': 'Enabled',
        'row.disabled': 'Disabled',
        'row.source': 'Source',
        'row.noRecord': 'No source record',
        'row.unmanaged': 'Unmanaged',
        'row.needsBackfill': 'Needs backfill',
        'row.nativeGithub': 'Native GitHub source',
        'row.noNativeGithub': 'No native GitHub source',
        'row.updateKind': 'Native update',
        'row.repository': 'Repository',
        'row.selector': 'Selector',
        'row.latestOp': 'Latest operation',
        'row.readOnlyReason': 'Read-only reason',
        'row.notRemovable': 'Not removable in this profile',
        'row.errorCode': 'Bundle error',
        'source.title': 'GitHub source',
        'source.intro': 'Source, update eligibility, and management actions for this plugin.',
        'source.note': 'Source records are sidecar data. Saving a source alone does not change the plugin\'s native install source or files. For updates, a saved GitHub source is preferred when it offers a newer version; otherwise the manager can fall back to a native update or another known GitHub source.',
        'source.entryMissing.title': 'Bundle data unavailable',
        'source.entryMissing.body': 'This bundle is not present in the installed profile list. It may be unavailable.',
        'source.native.title': 'Native bundle',
        'source.native.version': 'Installed version',
        'source.native.enabled': 'Enabled',
        'source.native.source': 'Native source',
        'source.native.github': 'GitHub repository',
        'source.native.updateKind': 'Native update kind',
        'source.native.updateEligible': 'Native update eligible',
        'source.native.needsBackfill': 'Needs source backfill',
        'source.native.readOnlyReason': 'Read-only reason',
        'source.native.error': 'Bundle error',
        'source.record.title': 'Source record',
        'source.record.none': 'No source record exists for this bundle.',
        'source.record.noneHelp': 'Use Set GitHub source to record the repository that provides this plugin.',
        'source.record.kind': 'Source kind',
        'source.record.managed': 'Managed',
        'source.record.repo': 'Repository',
        'source.record.subdirectory': 'Subdirectory',
        'source.record.selector': 'Selector',
        'source.record.commit': 'Commit',
        'source.record.tag': 'Tag',
        'source.record.manifestVersion': 'Manifest version',
        'source.record.installSpec': 'Install spec',
        'source.record.installedAt': 'Installed at',
        'source.record.updatedAt': 'Updated at',
        'source.record.verification.manifest': 'Manifest',
        'source.record.verification.matches': 'Version matches',
        'source.record.verification.method': 'Matched by',
        'source.record.verification.ref': 'Resolved ref',
        'source.record.noSelector': 'Fixed commit',
        'source.record.root': 'Repository root',
        'source.operations.title': 'Recent operations',
        'source.operations.empty': 'No operations for this bundle.',
        'sourceKind.github-install': 'GitHub install',
        'sourceKind.backfill': 'Backfill',
        'sourceKind.registry-install': 'npm registry',
        'selectorKind.branch': 'Branch',
        'selectorKind.tag': 'Tag',
        'selectorKind.release': 'Release',
        'selectorKind.commit': 'Commit',
        'updateKind.git': 'Git',
        'updateKind.github': 'GitHub source',
        'updateKind.registry': 'Registry',
        'sourceOrigin.record': 'Saved source record',
        'sourceOrigin.native-source': 'Installed GitHub source',
        'sourceOrigin.manifest': 'Package metadata',
        'verificationMethod.name-and-version': 'name + version',
        'verificationMethod.name-only': 'name only',
        'opKind.install': 'Install',
        'opKind.backfill': 'Backfill',
        'opPhase.plan': 'Plan',
        'opPhase.confirm': 'Confirm',
        'opPhase.rollback': 'Rollback',
        'opPhase.reconcile': 'Reconcile',
        'opStatus.planned': 'Planned',
        'opStatus.running': 'Running',
        'opStatus.succeeded': 'Succeeded',
        'opStatus.failed': 'Failed',
        'opStatus.needs-attention': 'Needs attention',
        'opStatus.expired': 'Expired',
        'common.working': 'Working…',
        'common.default': 'Default',
        'common.none': 'None',
        'button.close': 'Close',
        'button.cancel': 'Cancel',
        'button.confirm': 'Confirm',
        'button.install': 'Install from GitHub',
        'button.setSource': 'Set GitHub source',
        'button.update': 'Update',
        'button.checkRepo': 'Check repository',
        'button.confirmSource': 'Save source',
        'button.confirmInstall': 'Install',
        'button.confirmUpdate': 'Update now',
        'progress.installPlan': 'Checking the GitHub repository…',
        'progress.installConfirm': 'Installing the plugin…',
        'progress.sourcePlan': 'Reading the GitHub manifest…',
        'progress.sourceConfirm': 'Saving the GitHub source…',
        'progress.updatePlan': 'Checking for updates…',
        'progress.updateConfirm': 'Updating the plugin…',
        'install.title': 'Install from GitHub',
        'install.intro': 'Enter a public GitHub repository. The package is inspected in a temporary directory before anything is installed.',
        'install.url': 'Repository URL',
        'install.url.placeholder': 'https://github.com/owner/repo',
        'install.mode.label': 'Install method',
        'install.mode.github': 'GitHub repository',
        'install.mode.registry': 'npm package',
        'install.registry.packageName': 'npm package name',
        'install.registry.placeholder': '@scope/plugin-name or dsh-plugin-name',
        'install.registry.hint': 'Enter the published npm package name. The package must declare dsh.bundle; its versions are read from the npm registry.',
        'install.registry.version': 'Choose version',
        'install.registry.noVersions': 'No published versions were found for this package.',
        'install.registry.notBundle': 'not a DSH bundle',
        'install.identify': 'Detect versions',
        'install.identify.busy': 'Detecting…',
        'install.identify.hint': 'Read the repository branches, tags, and releases, then pick one.',
        'install.identify.kind': 'Version type',
        'install.identify.version': 'Choose version',
        'install.identify.repo': 'Repository',
        'install.identify.defaultBranch': 'Default branch',
        'install.identify.latestRelease': 'Latest release',
        'install.identify.chooseTag': 'Choose a tag',
        'install.identify.prerelease': 'prerelease',
        'install.identify.empty': 'No branches, tags, or releases were found. You can check the repository directly or enter a commit manually.',
        'install.identify.npm': 'npm package detected: this repository also publishes ',
        'install.identify.manual': 'Specify a commit manually',
        'install.identify.manualPlaceholder': '7-40 character commit hash',
        'install.identify.manualHint': 'When set, this commit overrides the version selection above.',
        'install.identify.warnings': 'Some lists could not be read',
        'install.refKind': 'Selector',
        'install.refKind.default': 'Default branch',
        'install.ref': 'Branch, tag, release, or commit',
        'install.ref.placeholder': 'Leave empty for the default branch or latest release',
        'install.subdirectory': 'Subdirectory (optional)',
        'install.subdirectory.placeholder': 'packages/plugin',
        'install.plan.title': 'Installation preflight',
        'install.plan.package': 'Package',
        'install.plan.version': 'Version',
        'install.plan.repo': 'Repository',
        'install.plan.commit': 'Commit',
        'install.plan.selector': 'Selector',
        'install.plan.subdirectory': 'Subdirectory',
        'install.plan.spec': 'Install spec',
        'install.plan.mirror': 'Domestic mirror',
        'install.plan.compatibility': 'DSH compatibility',
        'install.plan.risks': 'Risks',
        'install.plan.scripts': 'Lifecycle scripts',
        'install.plan.pendingBuilds': 'Build scripts awaiting approval',
        'install.plan.pendingBuilds.note': 'Installing will fail with BUILD_APPROVAL_REQUIRED until these scripts are explicitly approved. After the failure, use "Approve these build scripts and retry".',
        'install.plan.approveBuilds': 'I trust this plugin and approve these build scripts for this installation',
        'install.plan.warnings': 'Warnings',
        'install.plan.scripts.note': 'Declared lifecycle scripts may require separate Host approval before they run.',
        'install.plan.trust': 'Only install plugins you trust. The preflight does not execute repository code.',
        'install.warning.releaseAsset': 'The GitHub release provides a package asset; the release package will be installed instead of the Git source. The isolated dependency probe is skipped for release package installs.',
        'install.ignoreCompatibility': 'Ignore DSH compatibility and install anyway (not recommended)',
        'install.ignoreCompatibility.hint': 'Allows installing a plugin whose declared DSH requirements do not match this Host. The plugin may crash or lose data.',
        'install.success': 'Plugin installed',
        'install.success.body': 'The new plugin was installed. Refresh the Plugins page if it is not visible yet.',
        'compatibility.compatible': 'Compatible',
        'compatibility.exempted': 'Compatible via an exact-version exemption',
        'error.pendingBuilds': 'Pending build scripts',
        'error.approveBuilds': 'Approve these build scripts and retry',
        'error.approveBuilds.hint': 'Build scripts run repository code during installation. Approve only plugins you trust.',
        'error.canAllow': 'Enable the version-mismatch option and check the repository again to record name-only evidence.',
        'backfill.title': 'Set GitHub source',
        'backfill.intro': 'Record which public GitHub repository provides this installed plugin. Checking reads only the bundle manifest and declared patch files through the GitHub API; it does not download the repository. This only changes the manager source ledger. A saved source is preferred for future updates when it offers a newer version.',
        'backfill.url': 'Repository URL',
        'backfill.url.placeholder': 'https://github.com/owner/repo',
        'backfill.allowMismatch': 'Allow a version mismatch (record name-only evidence)',
        'backfill.plan.title': 'Source preview',
        'backfill.plan.repo': 'Repository',
        'backfill.plan.installed': 'Installed version',
        'backfill.plan.candidate': 'Repository version',
        'backfill.plan.match': 'Version match',
        'backfill.plan.method': 'Evidence',
        'backfill.plan.commit': 'Commit',
        'backfill.plan.warnings': 'Warnings',
        'backfill.success': 'GitHub source saved',
        'backfill.success.body': 'The manager now tracks this repository as the plugin source record.',
        'update.title': 'Update plugin',
        'update.intro': 'The manager resolves a native update or a GitHub-source update and replaces the installed version only after you confirm.',
        'update.plan.title': 'Update preview',
        'update.plan.kind': 'Update route',
        'update.plan.sourceOrigin': 'Source used',
        'update.plan.from': 'Installed version',
        'update.plan.to': 'Target version',
        'update.plan.registry': 'Registry',
        'update.plan.repo': 'Repository',
        'update.plan.commit': 'Commit',
        'update.plan.spec': 'Target spec',
        'update.plan.mirror': 'Domestic mirror',
        'update.plan.subdirectory': 'Subdirectory',
        'update.plan.scripts': 'Lifecycle scripts',
        'update.plan.warnings': 'Warnings',
        'update.plan.trust': 'If the update fails, the manager tries to restore the previously installed version.',
        'update.success': 'Plugin updated',
        'update.success.body': 'The plugin was updated to the target version.',
        'source.actions.title': 'Source and update actions',
        'source.actions.none': 'No source or update action is available for this bundle.',
        'opKind.update': 'Update',
        'button.changeSource': 'Change GitHub source',
        'install.ref.placeholder.required': 'Required for tag or commit.',
        'install.successRestart': 'Restart required',
        'install.successRestartBody': 'The plugin was installed, but DSH must be restarted before it becomes active.',
        'update.plan.compatibility': 'DSH compatibility',
        'update.options.title': 'Update options',
        'update.options.source': 'Install source',
        'update.options.target': 'Update target',
        'update.options.target.github': 'GitHub source',
        'update.options.target.registry': 'npm registry',
        'update.options.url': 'GitHub repository URL',
        'update.options.url.placeholder': 'https://github.com/owner/repo',
        'selfupdate.button': 'Self-update',
        'selfupdate.title': 'Update the manager itself',
        'selfupdate.intro': 'Check the manager\'s own GitHub releases and replace the installed version with the newest release package. The page reloads after the update; restart DeepSeek Harness to load it.',
        'selfupdate.check': 'Check for manager updates',
        'selfupdate.tag': 'Release tag',
        'selfupdate.success': 'Manager updated',
        'selfupdate.success.body': 'The manager was replaced with the release package. Restart DeepSeek Harness to load the new version.',
        'update.options.source.release': 'Release',
        'update.options.source.source': 'Source code',
        'update.options.source.registry': 'Registry',
        'update.options.version': 'Target version',
        'update.options.version.auto': 'Automatic (latest)',
        'update.options.version.placeholder': 'Select a version',
        'update.options.ignoreCompatibility': 'Ignore DSH compatibility and update anyway (not recommended)',
        'update.options.ignoreCompatibility.hint': 'Allows updating to a version whose declared DSH requirements do not match this Host. The plugin may crash or lose data.',
        'update.options.check': 'Check update',
        'update.options.refresh': 'Reload versions',
        'update.options.mirrors': 'Mirror priority',
        'update.options.back': 'Back to options',
        'update.options.loadingTargets': 'Loading available versions…',
        'update.options.noVersions': 'No versions are available for this source.',
        'update.options.incompatible': 'incompatible',
        'update.options.prerelease': 'prerelease',
        'update.options.deprecated': 'deprecated',
        'update.options.installed': 'installed',
        'progress.title': 'Operation progress',
        'progress.steps': 'Steps',
        'progress.log': 'Log output',
        'progress.empty': 'No log output yet.',
        'progress.dropped': 'Earlier log lines were truncated.',
        'progress.logPath': 'Full log',
        'progress.percent': '% complete',
        'progress.speed': 'Download speed',
        'progress.step.pending': 'Pending',
        'progress.step.running': 'Running',
        'progress.step.done': 'Done',
        'progress.step.failed': 'Failed',
        'progress.step.skipped': 'Skipped',
        'compatibility.incompatible-ignored': 'Compatibility ignored',
        'update.plan.risks': 'Risks',
        'update.successRestart': 'Restart required',
        'update.successRestartBody': 'The plugin was updated, but DSH must be restarted before the new version becomes active.',
        'source.record.nativeHelp': 'This plugin has a native GitHub source. Use Change GitHub source to save an overriding source record.',
        'error.nativeCode': 'Native error',
        'error.logPath': 'Log',
        'error.rollback': 'Rollback',
        'error.diagnostic': 'Diagnostic',
        'update.plan.installedSource': 'Installed source',
        'update.plan.rollback': 'Rollback',
        'update.plan.rollbackExact': 'version-pinned',
        'update.plan.rollbackBestEffort': 'source reinstall, verified',
        'update.warning.preflightScope': 'Preflight read only the package manifest and patch files; dependencies and lifecycle scripts are resolved when the installer runs.',
        'update.warning.bestEffortRollback': 'The installed source is not version-pinned; if this update fails, rollback reinstalls from that source and verifies the restored version.',
        'update.warning.manifestSource': 'The GitHub source was inferred from installed package metadata; use Change GitHub source to confirm or change it.',
        'update.warning.nameOnlySource': 'This saved GitHub source was recorded with name-only evidence; the update target is verified anew from the repository.',
        'update.warning.sourceSwitch': 'Confirming this update installs the plugin from the GitHub source above and replaces its previous installation source.',
        'error.originalError': 'Original error',
        'error.rollbackMessage': 'Rollback error',
        'error.restore': 'Restore result',
        'error.expectedVersion': 'Expected version',
        'error.restoredVersion': 'Restored version',
        'error.nativeState': 'Native state',
        'error.rollbackExact': 'Rollback precision',
        'button.mirrors': 'Domestic mirrors',
        'mirrors.title': 'Domestic GitHub mirrors',
        'mirrors.intro': 'GitHub download links are translated to the first enabled domestic mirror that has the repository. If no mirror has it, the official GitHub source is used.',
        'mirrors.empty': 'No domestic mirrors are configured. GitHub links use the official source.',
        'mirrors.name': 'Name (optional)',
        'mirrors.prefix': 'Proxy prefix URL',
        'mirrors.prefix.placeholder': 'https://ghproxy.net/',
        'mirrors.prefix.hint': 'GitHub URLs are prefixed with this address, for example https://ghproxy.net/https://github.com/owner/repo...',
        'mirrors.prefix.required': 'Enter a proxy prefix URL or at least one template.',
        'mirrors.advanced': 'Advanced templates',
        'mirrors.gitTemplate': 'Git template',
        'mirrors.downloadTemplate': 'Release download template',
        'mirrors.apiTemplate': 'GitHub API template',
        'mirrors.template.placeholder': 'https://example.com/{url}',
        'mirrors.template.hint': 'Placeholders: {url}, {owner}, {repo}, {tag}, {file}, {path}. An empty Git or download template falls back to the proxy prefix. The API uses official GitHub unless an API template is set.',
        'mirrors.add': 'Add mirror',
        'mirrors.enabled': 'Enabled',
        'mirrors.disabled': 'Disabled',
        'mirrors.enable': 'Enable',
        'mirrors.disable': 'Disable',
        'mirrors.delete': 'Delete',
        'mirrors.saved': 'Domestic mirror saved.',
        'mirrors.templates': 'Templates',
        'mirrors.repoProbe': 'Each enabled mirror is checked for the repository before it is used; unavailable mirrors are skipped automatically.',
        'mirrors.orderHint': 'Mirrors are tried from top to bottom; use the arrows to change priority.',
        'mirrors.priority': 'Priority',
        'mirrors.moveUp': 'Move up',
        'mirrors.moveDown': 'Move down',
        'mirrors.reordered': 'Mirror priority updated.',
        'button.logs': 'Logs',
        'button.viewLog': 'View log',
        'logs.title': 'Operation logs',
        'logs.intro': 'Read-only view of package manager and Git logs written by the Host plugin manager. Credentials are redacted.',
        'logs.empty': 'No log files were found yet.',
        'logs.loading': 'Loading logs…',
        'logs.refresh': 'Refresh logs',
        'logs.view': 'View',
        'logs.close': 'Close log',
        'logs.modified': 'Modified',
        'logs.size': 'Size',
        'logs.path': 'Path',
        'logs.truncated': 'Showing the tail of this log file; earlier content was truncated.',
        'logs.content': 'Log content',
        'logs.copyPath': 'Copy path',
        'logs.copied': 'Path copied.',
        'logs.selectHint': 'Select a log file to view its content.',
        'logs.unavailable': 'This log file is not available in the current profile log directory.',
        'tabs.label': 'GitHub manager sections',
        'tab.plugins': 'Plugins',
        'tab.mirrors': 'Domestic mirrors',
        'tab.npm': 'npm registries',
        'tab.logs': 'Logs',
        'mirrors.edit': 'Edit',
        'mirrors.saveEdit': 'Save changes',
        'mirrors.cancelEdit': 'Cancel',
        'mirrors.editing': 'Editing',
        'mirrors.editHint': 'Update this mirror\'s name, prefix URL, or templates.',
        'mirrors.namePlaceholder': 'Auto from URL',
        'mirrors.editSaved': 'Mirror updated.',
        'mirrors.order': 'Order',
        'npm.title': 'npm registries',
        'npm.intro': 'npm metadata queries and registry installs try the enabled registries from top to bottom.',
        'npm.empty': 'No npm registries are configured.',
        'npm.name': 'Name',
        'npm.url': 'Registry URL',
        'npm.url.placeholder': 'https://registry.npmmirror.com/',
        'npm.url.hint': 'An http(s) registry URL, for example https://registry.npmmirror.com/ or https://registry.npmjs.org/.',
        'npm.url.required': 'Enter an npm registry URL.',
        'npm.add': 'Add npm registry',
        'npm.saved': 'npm registry saved.',
        'npm.editSaved': 'npm registry updated.',
        'npm.editHint': 'Update this npm registry\'s name, URL, or enabled state.',
        'npm.reordered': 'npm registry priority updated.',
        'npm.orderHint': 'Registries are tried from top to bottom; use the arrows to change priority.',
        'npm.namePlaceholder': 'Auto from URL',
        'logs.open': 'Open logs',
        'logs.closeModal': 'Close logs',
        'button.back': 'Back',
      },
      zh: {
        'tab.title': 'GitHub 管理',
        'tab.intro': '管理已安装的第三方插件：从 GitHub 安装、设置或更改 GitHub 来源，并通过原生或 GitHub 来源渠道更新。',
        'tab.empty.title': '暂无可显示的第三方插件',
        'tab.empty.body': '从 GitHub 安装插件或稍后刷新。官方插件和本管理器自身不在此列表中显示。',
        'tab.listLabel': '第三方插件',
        'button.refresh': '刷新',
        'button.retry': '重试',
        'button.open': '打开插件',
        'common.loading': '加载中…',
        'common.refreshing': '刷新中…',
        'common.readOnly': '只读',
        'common.unknown': '未知',
        'common.yes': '是',
        'common.no': '否',
        'error.title': '无法加载 GitHub 管理数据',
        'error.code': '错误码',
        'error.message': '消息',
        'error.message.zh': '中文说明',
        'summary.label': '概览',
        'summary.thirdParty': '第三方插件',
        'summary.githubSource': '原生 GitHub 来源',
        'summary.sourceRecords': '来源记录',
        'summary.needingBackfill': '待补录来源',
        'summary.updateEligible': '可走原生更新',
        'row.enabled': '已启用',
        'row.disabled': '已禁用',
        'row.source': '来源',
        'row.noRecord': '无来源记录',
        'row.unmanaged': '未托管',
        'row.needsBackfill': '需要补录来源',
        'row.nativeGithub': '原生 GitHub 来源',
        'row.noNativeGithub': '无原生 GitHub 来源',
        'row.updateKind': '原生更新',
        'row.repository': '仓库',
        'row.selector': '选择器',
        'row.latestOp': '最近操作',
        'row.readOnlyReason': '只读原因',
        'row.notRemovable': '在当前 Profile 中不可移除',
        'row.errorCode': '插件错误',
        'source.title': 'GitHub 来源',
        'source.intro': '该插件的来源、更新资格和管理操作。',
        'source.note': '来源记录是旁路数据；仅保存来源不会改变插件的原生安装来源或插件文件。更新时优先使用已保存的 GitHub 来源（若它有更新版本），否则会回退到原生更新或其他已知 GitHub 来源。',
        'source.entryMissing.title': '插件数据不可用',
        'source.entryMissing.body': '该插件不在已安装 Profile 列表中，可能当前不可用。',
        'source.native.title': '原生插件信息',
        'source.native.version': '已安装版本',
        'source.native.enabled': '已启用',
        'source.native.source': '原生来源',
        'source.native.github': 'GitHub 仓库',
        'source.native.updateKind': '原生更新类型',
        'source.native.updateEligible': '可走原生更新',
        'source.native.needsBackfill': '需要补录来源',
        'source.native.readOnlyReason': '只读原因',
        'source.native.error': '插件错误',
        'source.record.title': '来源记录',
        'source.record.none': '该插件暂无来源记录。',
        'source.record.noneHelp': '点击“设置 GitHub 来源”，记录提供该插件的仓库。',
        'source.record.kind': '来源类型',
        'source.record.managed': '托管',
        'source.record.repo': '仓库',
        'source.record.subdirectory': '子目录',
        'source.record.selector': '选择器',
        'source.record.commit': '提交',
        'source.record.tag': '标签',
        'source.record.manifestVersion': '清单版本',
        'source.record.installSpec': '安装 Spec',
        'source.record.installedAt': '安装时间',
        'source.record.updatedAt': '更新时间',
        'source.record.verification.manifest': '清单',
        'source.record.verification.matches': '版本匹配',
        'source.record.verification.method': '匹配方式',
        'source.record.verification.ref': '解析引用',
        'source.record.noSelector': '固定提交',
        'source.record.root': '仓库根目录',
        'source.operations.title': '最近操作',
        'source.operations.empty': '该插件暂无操作记录。',
        'sourceKind.github-install': 'GitHub 安装',
        'sourceKind.backfill': '来源补录',
        'sourceKind.registry-install': 'npm 源安装',
        'selectorKind.branch': '分支',
        'selectorKind.tag': '标签',
        'selectorKind.release': '发布',
        'selectorKind.commit': '提交',
        'updateKind.git': 'Git',
        'updateKind.github': 'GitHub 来源',
        'updateKind.registry': 'Registry',
        'sourceOrigin.record': '已保存的来源记录',
        'sourceOrigin.native-source': '已安装的 GitHub 来源',
        'sourceOrigin.manifest': '包元数据',
        'verificationMethod.name-and-version': '名称 + 版本',
        'verificationMethod.name-only': '仅名称',
        'opKind.install': '安装',
        'opKind.backfill': '补录',
        'opPhase.plan': '计划',
        'opPhase.confirm': '确认',
        'opPhase.rollback': '回滚',
        'opPhase.reconcile': '对账',
        'opStatus.planned': '已计划',
        'opStatus.running': '执行中',
        'opStatus.succeeded': '成功',
        'opStatus.failed': '失败',
        'opStatus.needs-attention': '需关注',
        'opStatus.expired': '已过期',
        'common.working': '处理中…',
        'common.default': '默认',
        'common.none': '无',
        'button.close': '关闭',
        'button.cancel': '取消',
        'button.confirm': '确认',
        'button.install': '从 GitHub 安装',
        'button.setSource': '设置 GitHub 来源',
        'button.update': '更新',
        'button.checkRepo': '检查仓库',
        'button.confirmSource': '保存来源',
        'button.confirmInstall': '安装',
        'button.confirmUpdate': '确认更新',
        'progress.installPlan': '正在检查 GitHub 仓库…',
        'progress.installConfirm': '正在安装插件…',
        'progress.sourcePlan': '正在读取 GitHub 清单…',
        'progress.sourceConfirm': '正在保存 GitHub 来源…',
        'progress.updatePlan': '正在检查更新…',
        'progress.updateConfirm': '正在更新插件…',
        'install.title': '从 GitHub 安装',
        'install.intro': '输入公开 GitHub 仓库。安装前会在临时目录中检查包，不会执行仓库代码。',
        'install.url': '仓库 URL',
        'install.url.placeholder': 'https://github.com/owner/repo',
        'install.mode.label': '安装方式',
        'install.mode.github': 'GitHub 仓库',
        'install.mode.registry': 'npm 包',
        'install.registry.packageName': 'npm 包名',
        'install.registry.placeholder': '@scope/plugin-name 或 dsh-plugin-name',
        'install.registry.hint': '输入已发布的 npm 包名，该包必须声明 dsh.bundle；版本列表从 npm 源读取。',
        'install.registry.version': '选择版本',
        'install.registry.noVersions': '这个包没有可用的已发布版本。',
        'install.registry.notBundle': '不是 DSH 插件包',
        'install.identify': '识别选项',
        'install.identify.busy': '识别中…',
        'install.identify.hint': '点击按钮自动读取该仓库的分支、标签和发布版本，再从中选择。',
        'install.identify.kind': '版本类型',
        'install.identify.version': '选择版本',
        'install.identify.repo': '仓库',
        'install.identify.defaultBranch': '默认分支',
        'install.identify.latestRelease': '最新发布',
        'install.identify.chooseTag': '选择标签',
        'install.identify.prerelease': '预发布',
        'install.identify.empty': '没有找到分支、标签或发布版本，可直接检查仓库或手动填写提交。',
        'install.identify.npm': '已识别 npm 包：该仓库同时发布 ',
        'install.identify.manual': '手动指定提交',
        'install.identify.manualPlaceholder': '7-40 位提交哈希',
        'install.identify.manualHint': '填写后会覆盖上面的版本选择，直接按该提交安装。',
        'install.identify.warnings': '部分列表读取失败',
        'install.refKind': '版本选择',
        'install.refKind.default': '默认分支',
        'install.ref': '分支、标签、发布或提交',
        'install.ref.placeholder': '留空以使用默认分支或最新发布',
        'install.subdirectory': '子目录（可选）',
        'install.subdirectory.placeholder': 'packages/plugin',
        'install.plan.title': '安装预检',
        'install.plan.package': '包',
        'install.plan.version': '版本',
        'install.plan.repo': '仓库',
        'install.plan.commit': '提交',
        'install.plan.selector': '选择器',
        'install.plan.subdirectory': '子目录',
        'install.plan.spec': '安装 Spec',
        'install.plan.mirror': '国内源',
        'install.plan.compatibility': 'DSH 兼容性',
        'install.plan.risks': '风险',
        'install.plan.scripts': '生命周期脚本',
        'install.plan.pendingBuilds': '待批准的构建脚本',
        'install.plan.pendingBuilds.note': '未明确批准前安装会以 BUILD_APPROVAL_REQUIRED 失败；失败后可点击“批准这些构建脚本并重试”。',
        'install.plan.approveBuilds': '我信任此插件，并批准本次安装执行这些构建脚本',
        'install.plan.warnings': '警告',
        'install.plan.scripts.note': '声明的生命周期脚本可能需要宿主单独批准后才会运行。',
        'install.plan.trust': '只安装你信任的插件。预检不会执行仓库代码。',
        'install.warning.releaseAsset': '该 GitHub 发行版提供了安装包资产；将安装发行版安装包而不是 Git 源码。发行版安装方式不会执行隔离依赖探测。',
        'install.ignoreCompatibility': '无视 DSH 兼容性，仍然安装（不推荐）',
        'install.ignoreCompatibility.hint': '允许安装声明要求与当前宿主不匹配的插件；插件可能导致崩溃或数据丢失。',
        'install.success': '插件已安装',
        'install.success.body': '新插件已安装。如 Plugins 页尚未显示，请刷新页面。',
        'compatibility.compatible': '兼容',
        'compatibility.exempted': '通过精确版本豁免兼容',
        'error.pendingBuilds': '待批准的构建脚本',
        'error.approveBuilds': '批准这些构建脚本并重试',
        'error.approveBuilds.hint': '构建脚本会在安装时执行仓库代码，请只批准你信任的插件。',
        'error.canAllow': '勾选“允许版本不一致”后再次检查仓库，可仅按名称记录来源。',
        'backfill.title': '设置 GitHub 来源',
        'backfill.intro': '记录提供该已安装插件的公开 GitHub 仓库。检查只通过 GitHub API 读取 bundle 清单和声明的补丁文件，不下载整个仓库。此操作只更新本管理器的来源账本。已保存的来源在有更新版本时会优先用于后续更新。',
        'backfill.url': '仓库 URL',
        'backfill.url.placeholder': 'https://github.com/owner/repo',
        'backfill.allowMismatch': '允许版本不一致（仅按名称记录证据）',
        'backfill.plan.title': '来源预览',
        'backfill.plan.repo': '仓库',
        'backfill.plan.installed': '已安装版本',
        'backfill.plan.candidate': '仓库版本',
        'backfill.plan.match': '版本匹配',
        'backfill.plan.method': '证据方式',
        'backfill.plan.commit': '提交',
        'backfill.plan.warnings': '警告',
        'backfill.success': 'GitHub 来源已保存',
        'backfill.success.body': '管理器现在将此仓库记录为该插件的来源。',
        'update.title': '更新插件',
        'update.intro': '管理器会解析原生更新或 GitHub 来源更新，并且只在你确认后替换已安装版本。',
        'update.plan.title': '更新预览',
        'update.plan.kind': '更新方式',
        'update.plan.sourceOrigin': '采用的来源',
        'update.plan.from': '已安装版本',
        'update.plan.to': '目标版本',
        'update.plan.registry': 'Registry',
        'update.plan.repo': '仓库',
        'update.plan.commit': '提交',
        'update.plan.spec': '目标 Spec',
        'update.plan.mirror': '国内源',
        'update.plan.subdirectory': '子目录',
        'update.plan.scripts': '生命周期脚本',
        'update.plan.warnings': '警告',
        'update.plan.trust': '如果更新失败，管理器会尝试恢复先前安装的版本。',
        'update.success': '插件已更新',
        'update.success.body': '插件已更新到目标版本。',
        'source.actions.title': '来源与更新操作',
        'source.actions.none': '该插件没有可用的来源或更新操作。',
        'opKind.update': '更新',
        'button.changeSource': '更改 GitHub 来源',
        'install.ref.placeholder.required': '标签或提交必须填写。',
        'install.successRestart': '需要重启',
        'install.successRestartBody': '插件已安装，但需要重启 DSH 后才会生效。',
        'update.plan.compatibility': 'DSH 兼容性',
        'update.options.title': '更新选项',
        'update.options.source': '安装来源',
        'update.options.target': '更新目标',
        'update.options.target.github': 'GitHub 来源',
        'update.options.target.registry': 'npm 源',
        'update.options.url': 'GitHub 仓库地址',
        'update.options.url.placeholder': 'https://github.com/owner/repo',
        'selfupdate.button': '自更新',
        'selfupdate.title': '更新管理器自身',
        'selfupdate.intro': '检查管理器自己的 GitHub 发布版本，并用最新发行版安装包替换当前安装。更新完成后本页会重载；需重启 DeepSeek Harness 才会加载新版本。',
        'selfupdate.check': '检查管理器更新',
        'selfupdate.tag': '发布标签',
        'selfupdate.success': '管理器已更新',
        'selfupdate.success.body': '管理器已替换为发行版安装包。请重启 DeepSeek Harness 以加载新版本。',
        'update.options.source.release': '发行版',
        'update.options.source.source': '源码安装',
        'update.options.source.registry': 'Registry',
        'update.options.version': '目标版本',
        'update.options.version.auto': '自动（最新）',
        'update.options.version.placeholder': '选择版本',
        'update.options.ignoreCompatibility': '无视 DSH 兼容性，仍然更新（不推荐）',
        'update.options.ignoreCompatibility.hint': '允许更新到声明要求与当前宿主不匹配的版本；插件可能导致崩溃或数据丢失。',
        'update.options.check': '检查更新',
        'update.options.refresh': '重新加载版本',
        'update.options.mirrors': '国内源优先级',
        'update.options.back': '返回修改选项',
        'update.options.loadingTargets': '正在加载可用版本…',
        'update.options.noVersions': '该来源没有可用版本。',
        'update.options.incompatible': '不兼容',
        'update.options.prerelease': '预发布',
        'update.options.deprecated': '已弃用',
        'update.options.installed': '已安装',
        'progress.title': '操作进度',
        'progress.steps': '步骤',
        'progress.log': '日志输出',
        'progress.empty': '暂无日志输出。',
        'progress.dropped': '较早的日志行已被截断。',
        'progress.logPath': '完整日志',
        'progress.percent': '% 完成',
        'progress.speed': '下载速度',
        'progress.step.pending': '等待中',
        'progress.step.running': '进行中',
        'progress.step.done': '已完成',
        'progress.step.failed': '失败',
        'progress.step.skipped': '已跳过',
        'compatibility.incompatible-ignored': '已无视兼容性',
        'update.plan.risks': '风险',
        'update.successRestart': '需要重启',
        'update.successRestartBody': '插件已更新，但需要重启 DSH 后新版本才会生效。',
        'source.record.nativeHelp': '该插件已有原生 GitHub 来源；可使用“更改 GitHub 来源”保存一条覆盖来源记录。',
        'error.nativeCode': '原生错误',
        'error.logPath': '日志',
        'error.rollback': '回滚',
        'error.diagnostic': '诊断',
        'update.plan.installedSource': '当前安装来源',
        'update.plan.rollback': '回滚',
        'update.plan.rollbackExact': '版本固定',
        'update.plan.rollbackBestEffort': '重装来源并校验',
        'update.warning.preflightScope': '预检只读取包清单和补丁文件；依赖和生命周期脚本会在安装器执行时解析。',
        'update.warning.bestEffortRollback': '当前安装来源未固定版本；如果本次更新失败，回滚会从该来源重装并校验恢复后的版本。',
        'update.warning.manifestSource': 'GitHub 来源由已安装包的元数据推断；请使用“更改 GitHub 来源”确认或修改。',
        'update.warning.nameOnlySource': '保存的 GitHub 来源仅以名称证据记录；更新目标会从仓库重新校验。',
        'update.warning.sourceSwitch': '确认后将按上面的 GitHub 来源安装插件，并替换此前的安装来源。',
        'error.originalError': '原始错误',
        'error.rollbackMessage': '回滚错误',
        'error.restore': '恢复结果',
        'error.expectedVersion': '期望版本',
        'error.restoredVersion': '恢复版本',
        'error.nativeState': '原生状态',
        'error.rollbackExact': '回滚精度',
        'button.mirrors': '国内源',
        'mirrors.title': '国内 GitHub 加速源',
        'mirrors.intro': 'GitHub 下载链接会自动翻译为已启用国内源的链接；如果该源没有这个仓库，会依次尝试下一个源，最后回退到 GitHub 官方源。',
        'mirrors.empty': '尚未添加国内源，GitHub 链接将直接使用官方源。',
        'mirrors.name': '名称（可选）',
        'mirrors.prefix': '加速前缀 URL',
        'mirrors.prefix.placeholder': 'https://ghproxy.net/',
        'mirrors.prefix.hint': '例如填写 https://ghproxy.net/ 后，链接会翻译为 https://ghproxy.net/https://github.com/owner/repo...',
        'mirrors.prefix.required': '请填写加速前缀 URL 或至少一个模板。',
        'mirrors.advanced': '高级模板',
        'mirrors.gitTemplate': 'Git 模板',
        'mirrors.downloadTemplate': '发行版下载模板',
        'mirrors.apiTemplate': 'GitHub API 模板',
        'mirrors.template.placeholder': 'https://example.com/{url}',
        'mirrors.template.hint': '可用占位符：{url}、{owner}、{repo}、{tag}、{file}、{path}。Git 和下载模板留空时使用加速前缀；API 未设置模板时使用 GitHub 官方 API。',
        'mirrors.add': '添加国内源',
        'mirrors.enabled': '已启用',
        'mirrors.disabled': '已停用',
        'mirrors.enable': '启用',
        'mirrors.disable': '停用',
        'mirrors.delete': '删除',
        'mirrors.saved': '国内源已保存。',
        'mirrors.templates': '模板',
        'mirrors.repoProbe': '使用前会先探测该源是否包含目标仓库；不可用的源会自动跳过，最终回退到 GitHub 官方源。',
        'mirrors.orderHint': '国内源按从上到下的顺序依次尝试，可用上下箭头调整优先级。',
        'mirrors.priority': '优先级',
        'mirrors.moveUp': '上移',
        'mirrors.moveDown': '下移',
        'mirrors.reordered': '国内源优先级已更新。',
        'button.logs': '日志',
        'button.viewLog': '查看日志',
        'logs.title': '操作日志',
        'logs.intro': '只读查看宿主插件管理器生成的包管理器和 Git 日志，敏感信息已脱敏。',
        'logs.empty': '暂时没有找到日志文件。',
        'logs.loading': '正在加载日志…',
        'logs.refresh': '刷新日志',
        'logs.view': '查看',
        'logs.close': '关闭日志',
        'logs.modified': '修改时间',
        'logs.size': '大小',
        'logs.path': '路径',
        'logs.truncated': '仅显示该日志文件的末尾内容，较早的内容已截断。',
        'logs.content': '日志内容',
        'logs.copyPath': '复制路径',
        'logs.copied': '路径已复制。',
        'logs.selectHint': '选择一个日志文件查看内容。',
        'logs.unavailable': '当前 profile 的日志目录中不存在该日志文件。',
        'tabs.label': 'GitHub 管理分区',
        'tab.plugins': '插件',
        'tab.mirrors': '国内源',
        'tab.npm': 'npm 源',
        'tab.logs': '日志',
        'mirrors.edit': '编辑',
        'mirrors.saveEdit': '保存修改',
        'mirrors.cancelEdit': '取消',
        'mirrors.editing': '正在编辑',
        'mirrors.editHint': '修改这个国内源的名称、加速前缀 URL 或模板。',
        'mirrors.namePlaceholder': '留空则根据 URL 自动生成',
        'mirrors.editSaved': '国内源已更新。',
        'mirrors.order': '顺序',
        'npm.title': 'npm 源',
        'npm.intro': 'npm 元数据查询和 npm 包安装会按顺序尝试启用的 npm 源。',
        'npm.empty': '尚未配置 npm 源。',
        'npm.name': '名称',
        'npm.url': '源地址',
        'npm.url.placeholder': 'https://registry.npmmirror.com/',
        'npm.url.hint': '填写 http(s) 源地址，例如 https://registry.npmmirror.com/ 或 https://registry.npmjs.org/。',
        'npm.url.required': '请输入 npm 源地址。',
        'npm.add': '添加 npm 源',
        'npm.saved': 'npm 源已保存。',
        'npm.editSaved': 'npm 源已更新。',
        'npm.editHint': '修改这个 npm 源的名称、地址或启用状态。',
        'npm.reordered': 'npm 源顺序已更新。',
        'npm.orderHint': '按从上到下的顺序尝试 npm 源，可用箭头调整优先级。',
        'npm.namePlaceholder': '留空则根据 URL 自动生成',
        'logs.open': '打开日志',
        'logs.closeModal': '关闭日志',
        'button.back': '返回',
      },
    };

    class RpcError extends Error {
      constructor(code, message, status = 0, details = null, messageZh = null) {
        super(message);
        this.name = 'RpcError';
        this.code = code;
        this.status = status;
        this.details = details;
        this.messageZh = typeof messageZh === 'string' && messageZh !== '' ? messageZh : null;
      }
    }

    async function callRpc(action, payload = {}) {
      let response;
      try {
        response = await fetch(RPC_PATH, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ...payload, action }),
        });
      } catch (error) {
        throw new RpcError(
          'NETWORK_FAILED',
          error instanceof Error ? error.message : String(error),
        );
      }
      let body = null;
      try {
        body = await response.json();
      } catch {
        body = null;
      }
      if (!response.ok) {
        const failure = body && typeof body === 'object' ? body.error : null;
        throw new RpcError(
          failure && typeof failure.code === 'string' ? failure.code : 'HTTP_' + response.status,
          failure && typeof failure.message === 'string' ? failure.message : 'HTTP ' + response.status,
          response.status,
          failure && typeof failure === 'object' && failure.details !== undefined ? failure.details : null,
          failure && typeof failure.messageZh === 'string' ? failure.messageZh : null,
        );
      }
      if (!body || body.ok !== true) {
        const failure = body && typeof body === 'object' ? body.error : null;
        throw new RpcError(
          failure && typeof failure.code === 'string' ? failure.code : 'INVALID_RESPONSE',
          failure && typeof failure.message === 'string'
            ? failure.message
            : 'The Host returned an invalid RPC response.',
          response.status,
          failure && typeof failure === 'object' && failure.details !== undefined ? failure.details : null,
          failure && typeof failure.messageZh === 'string' ? failure.messageZh : null,
        );
      }
      return body.result;
    }

    function asArray(value) {
      return Array.isArray(value) ? value : [];
    }

    function useManagerData() {
      const [state, setState] = useState({
        data: null,
        loading: true,
        refreshing: false,
        error: null,
      });
      const [reloadKey, setReloadKey] = useState(0);
      const reload = useCallback(() => {
        setReloadKey(value => value + 1);
      }, []);

      useEffect(() => {
        let cancelled = false;
        setState(previous => ({
          data: previous.data,
          loading: previous.data === null,
          refreshing: true,
          error: null,
        }));
        Promise.all([
          callRpc('scan'),
          callRpc('sources'),
          callRpc('operations', { limit: OPERATIONS_LIMIT }),
          callRpc('mirrors'),
          callRpc('npm-registries'),
        ]).then(([scan, sources, operations, mirrors, npmRegistries]) => {
          if (cancelled) return;
          setState({
            data: { scan, sources, operations, mirrors, npmRegistries },
            loading: false,
            refreshing: false,
            error: null,
          });
        }).catch(error => {
          if (cancelled) return;
          setState(previous => ({
            data: previous.data,
            loading: false,
            refreshing: false,
            error,
          }));
        });
        return () => {
          cancelled = true;
        };
      }, [reloadKey]);

      return { ...state, reload };
    }

    function enumText(t, group, value) {
      if (value === null || value === undefined || value === '') return '—';
      const key = group + '.' + String(value);
      const text = t(key);
      return text === key ? String(value) : text;
    }

    const UPDATE_WARNING_KEYS = {
      'Preflight read only the package manifest and patch files; dependencies and lifecycle scripts are resolved when the installer runs.': 'update.warning.preflightScope',
      'The installed source is not version-pinned; if this update fails, rollback reinstalls from that source and verifies the restored version.': 'update.warning.bestEffortRollback',
      'The GitHub source was inferred from installed package metadata; use Change GitHub source to confirm or change it.': 'update.warning.manifestSource',
      'This saved GitHub source was recorded with name-only evidence; the update target is verified anew from the repository.': 'update.warning.nameOnlySource',
      'Confirming this update installs the plugin from the GitHub source above and replaces its previous installation source.': 'update.warning.sourceSwitch',
      'The GitHub release provides a package asset; the release package will be installed instead of the Git source. The isolated dependency probe is skipped for release package installs.': 'install.warning.releaseAsset',
    };

    function updateWarningText(t, warning) {
      const key = UPDATE_WARNING_KEYS[warning];
      return key ? t(key) : warning;
    }

    function yesNo(t, value) {
      if (value === null || value === undefined) return '—';
      return value ? t('common.yes') : t('common.no');
    }

    function formatTime(value) {
      if (typeof value !== 'string' || value.length === 0) return '—';
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) return value;
      return date.toLocaleString();
    }

    function formatSpeed(bytesPerSecond) {
      if (typeof bytesPerSecond !== 'number' || !Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return '';
      if (bytesPerSecond < 1024) return Math.round(bytesPerSecond) + ' B/s';
      const units = ['KiB/s', 'MiB/s', 'GiB/s'];
      let value = bytesPerSecond / 1024;
      let index = 0;
      while (value >= 1024 && index < units.length - 1) {
        value /= 1024;
        index += 1;
      }
      return value.toFixed(1) + ' ' + units[index];
    }

    function selectorText(t, selector) {
      if (!selector) return t('source.record.noSelector');
      return enumText(t, 'selectorKind', selector.kind) + ' ' + selector.value;
    }

    function refText(t, refKind, ref) {
      if (!ref) return '—';
      return refKind ? enumText(t, 'selectorKind', refKind) + ' ' + ref : String(ref);
    }

    function statusTone(status) {
      if (status === 'failed' || status === 'needs-attention' || status === 'expired') return 'danger';
      if (status === 'running' || status === 'planned') return 'warn';
      if (status === 'succeeded') return 'success';
      return 'neutral';
    }

    function readErrorCode(error) {
      return error && typeof error === 'object' && typeof error.code === 'string' && error.code
        ? error.code
        : null;
    }

    function readErrorMessage(error) {
      if (error && typeof error === 'object' && typeof error.message === 'string' && error.message) {
        return error.message;
      }
      if (error !== null && error !== undefined) return String(error);
      return null;
    }

    function readErrorDetails(error) {
      return error && typeof error === 'object' && error.details && typeof error.details === 'object'
        ? error.details
        : null;
    }

    function makeIndex(data) {
      const entries = asArray(data && data.scan ? data.scan.entries : null);
      const sources = asArray(data ? data.sources : null);
      const operations = asArray(data ? data.operations : null);
      const mirrors = asArray(data ? data.mirrors : null);
      const npmRegistries = asArray(data ? data.npmRegistries : null);
      const sourceByBundle = new Map();
      for (const source of sources) {
        if (source && typeof source.bundleName === 'string') {
          sourceByBundle.set(source.bundleName, source);
        }
      }
      const latestByBundle = new Map();
      for (const operation of operations) {
        const bundleName = operation && operation.target ? operation.target.bundleName : null;
        if (typeof bundleName === 'string' && !latestByBundle.has(bundleName)) {
          latestByBundle.set(bundleName, operation);
        }
      }
      return { entries, sources, operations, mirrors, npmRegistries, sourceByBundle, latestByBundle };
    }

    function Badge({ tone = 'neutral', title, children }) {
      if (children === null || children === undefined || children === false) return null;
      return h('span', { className: 'ghpm-badge ghpm-badge-' + tone, title }, children);
    }

    function Field({ label, mono = false, children }) {
      const content = children === null || children === undefined || children === ''
        ? '—'
        : children;
      return h(React.Fragment, null,
        h('dt', { className: 'ghpm-field-label' }, label),
        h('dd', { className: 'ghpm-field-value' + (mono ? ' ghpm-mono' : '') }, content),
      );
    }

    function LoadingState({ t }) {
      return h('div', { className: 'ghpm-state', role: 'status', 'aria-live': 'polite' },
        h('div', { className: 'ghpm-state-title' }, t('common.loading')),
        h('div', { className: 'ghpm-skeleton-list', 'aria-hidden': true },
          [0, 1, 2].map(index => h('div', { key: index, className: 'ghpm-skeleton' },
            h('div', { className: 'ghpm-skeleton-line' }),
            h('div', { className: 'ghpm-skeleton-line ghpm-skeleton-line-short' }),
          )),
        ),
      );
    }

    function ErrorState({ t, error, onRetry }) {
      const code = readErrorCode(error) || t('common.unknown');
      const message = readErrorMessage(error) || t('common.unknown');
      const messageZh = error && typeof error.messageZh === 'string' && error.messageZh && error.messageZh !== message
        ? error.messageZh
        : null;
      return h('div', { className: 'ghpm-error-box', role: 'alert' },
        h('div', { className: 'ghpm-error-title' }, t('error.title')),
        h('div', { className: 'ghpm-error-line' },
          h('span', { className: 'ghpm-error-label' }, t('error.code') + ': '),
          h('code', { className: 'ghpm-mono ghpm-error-code' }, code),
        ),
        messageZh
          ? h('div', { className: 'ghpm-error-line' },
              h('span', { className: 'ghpm-error-label' }, t('error.message.zh') + ': '),
              h('span', null, messageZh),
            )
          : null,
        h('div', { className: 'ghpm-error-line' },
          h('span', { className: 'ghpm-error-label' }, t('error.message') + ': '),
          h('span', null, message),
        ),
        h('div', { className: 'ghpm-error-actions' },
          h('button', { type: 'button', className: 'ghpm-button ghpm-button-small', onClick: onRetry }, t('button.retry')),
        ),
      );
    }

    function InlineError({ t, error, onRetry }) {
      const code = readErrorCode(error) || t('common.unknown');
      const message = readErrorMessage(error) || t('common.unknown');
      const messageZh = error && typeof error.messageZh === 'string' && error.messageZh && error.messageZh !== message
        ? error.messageZh
        : null;
      return h('div', { className: 'ghpm-error-box ghpm-error-inline', role: 'alert' },
        h('div', { className: 'ghpm-error-line' },
          h('span', { className: 'ghpm-error-label' }, t('error.code') + ': '),
          h('code', { className: 'ghpm-mono ghpm-error-code' }, code),
          h('span', { className: 'ghpm-error-label' }, ' — ' + t('error.message') + ': '),
          h('span', null, message),
        ),
        messageZh
          ? h('div', { className: 'ghpm-error-line' },
              h('span', { className: 'ghpm-error-label' }, t('error.message.zh') + ': '),
              h('span', null, messageZh),
            )
          : null,
        h('div', { className: 'ghpm-error-actions' },
          h('button', { type: 'button', className: 'ghpm-button ghpm-button-small', onClick: onRetry }, t('button.retry')),
        ),
      );
    }

    function EmptyState({ t, title, body }) {
      return h('div', { className: 'ghpm-state' },
        h('div', { className: 'ghpm-state-title' }, title),
        h('p', { className: 'ghpm-state-body' }, body),
      );
    }

    function newProgressId() {
      if (typeof crypto !== 'undefined' && crypto && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
      }
      return 'ghpm-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
    }

    function useProgress(progressId) {
      const [progress, setProgress] = useState(null);
      useEffect(() => {
        if (!progressId) {
          setProgress(null);
          return undefined;
        }
        let cancelled = false;
        let timer = null;
        const poll = async () => {
          try {
            const value = await callRpc('progress', { id: progressId });
            if (!cancelled) setProgress(value);
            if (!cancelled && value && value.status === 'running') {
              timer = setTimeout(poll, 250);
            }
          } catch (pollError) {
            if (!cancelled) timer = setTimeout(poll, 1000);
          }
        };
        poll();
        return () => {
          cancelled = true;
          if (timer) clearTimeout(timer);
        };
      }, [progressId]);
      return progress;
    }

    function formatBytes(value) {
      const bytes = typeof value === 'number' && Number.isFinite(value) ? value : 0;
      if (bytes < 1024) return String(bytes) + ' B';
      if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
      return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
    }

    function LogViewer({ t, initialPath, onClose, modal = false }) {
      const [logs, setLogs] = useState([]);
      const [loading, setLoading] = useState(true);
      const [error, setError] = useState(null);
      const [selected, setSelected] = useState(null);
      const [selectedPath, setSelectedPath] = useState(initialPath || null);
      const [logContent, setLogContent] = useState(null);
      const [contentLoading, setContentLoading] = useState(false);
      const [contentError, setContentError] = useState(null);
      const [copied, setCopied] = useState(false);
      const [reloadKey, setReloadKey] = useState(0);

      const refresh = useCallback(() => setReloadKey(value => value + 1), []);

      useEffect(() => {
        let cancelled = false;
        setLoading(true);
        setError(null);
        callRpc('list-logs', { limit: 60 }).then(result => {
          if (cancelled) return;
          setLogs(asArray(result));
        }).catch(loadError => {
          if (!cancelled) setError(loadError);
        }).finally(() => {
          if (!cancelled) setLoading(false);
        });
        return () => { cancelled = true; };
      }, [reloadKey]);

      useEffect(() => {
        if (!selectedPath) {
          setLogContent(null);
          setContentError(null);
          return undefined;
        }
        let cancelled = false;
        setContentLoading(true);
        setContentError(null);
        callRpc('read-log', { path: selectedPath }).then(result => {
          if (!cancelled) setLogContent(result);
        }).catch(readError => {
          if (!cancelled) {
            setLogContent(null);
            setContentError(readError);
          }
        }).finally(() => {
          if (!cancelled) setContentLoading(false);
        });
        return () => { cancelled = true; };
      }, [selectedPath, reloadKey]);

      const openLog = useCallback(log => {
        setSelected(log);
        setSelectedPath(log.path);
        setCopied(false);
      }, []);

      const copyPath = useCallback(path => {
        if (!path) return;
        try {
          if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            navigator.clipboard.writeText(path).then(() => setCopied(true)).catch(() => {});
            return;
          }
        } catch {
          // Clipboard access may be unavailable in this environment.
        }
      }, []);

      const current = selected || (selectedPath ? logs.find(log => log.path === selectedPath) || null : null);
      const panel = h('div', { className: 'ghpm-action-panel ghpm-logs', role: 'region', 'aria-label': t('logs.title') },
        h('div', { className: 'ghpm-panel-head' },
          h('div', null,
            h('h4', { className: 'ghpm-section-title' }, t('logs.title')),
            h('p', { className: 'ghpm-note' }, t('logs.intro')),
          ),
          h('div', { className: 'ghpm-toolbar' },
            h('button', {
              type: 'button',
              className: 'ghpm-button ghpm-button-small',
              onClick: refresh,
              disabled: loading,
            }, loading ? t('logs.loading') : t('logs.refresh')),
            onClose
              ? h('button', {
                  type: 'button',
                  className: 'ghpm-button ghpm-button-small',
                  onClick: onClose,
                }, t('button.close'))
              : null,
          ),
        ),
        error ? h(ActionError, { t, error }) : null,
        h('div', { className: 'ghpm-logs-body' },
          h('div', { className: 'ghpm-logs-list', role: 'list', 'aria-label': t('logs.title') },
            logs.length === 0 && !loading
              ? h('p', { className: 'ghpm-note' }, t('logs.empty'))
              : logs.map(log => h('button', {
                  key: log.path,
                  type: 'button',
                  role: 'listitem',
                  className: 'ghpm-log-item' + (selectedPath === log.path ? ' ghpm-log-item-active' : ''),
                  onClick: () => openLog(log),
                },
                  h('span', { className: 'ghpm-log-item-name' },
                    h(Badge, { tone: log.kind === 'git' ? 'info' : 'neutral' }, log.kind === 'git' ? 'Git' : 'pnpm'),
                    h('span', { className: 'ghpm-mono' }, log.name + '/' + log.file),
                  ),
                  h('span', { className: 'ghpm-log-item-meta' },
                    formatTime(log.modifiedAt) + ' · ' + formatBytes(log.size),
                  ),
                )),
          ),
          h('div', { className: 'ghpm-logs-view', role: 'region', 'aria-label': t('logs.content') },
            current
              ? h('div', { className: 'ghpm-logs-view-head' },
                  h('div', { className: 'ghpm-logs-view-title' },
                    h('span', { className: 'ghpm-plan-subtitle' }, current.name + '/' + current.file),
                    h('code', { className: 'ghpm-mono ghpm-progress-log-path' }, current.path),
                  ),
                  h('div', { className: 'ghpm-toolbar' },
                    h('button', {
                      type: 'button',
                      className: 'ghpm-button ghpm-button-small',
                      onClick: () => copyPath(current.path),
                    }, copied ? t('logs.copied') : t('logs.copyPath')),
                    h('button', {
                      type: 'button',
                      className: 'ghpm-button ghpm-button-small',
                      onClick: () => { setSelected(null); setSelectedPath(null); setLogContent(null); },
                    }, t('logs.close')),
                  ),
                )
              : null,
            contentLoading ? h('p', { className: 'ghpm-note' }, t('logs.loading')) : null,
            contentError ? h(ActionError, { t, error: contentError }) : null,
            logContent
              ? h(React.Fragment, null,
                  logContent.truncated ? h('p', { className: 'ghpm-note' }, t('logs.truncated')) : null,
                  h('pre', { className: 'ghpm-progress-log-body ghpm-logs-content', 'aria-label': t('logs.content') }, logContent.content || ''),
                )
              : (!contentLoading && !contentError && !selectedPath
                  ? h('p', { className: 'ghpm-note' }, t('logs.selectHint'))
                  : null),
          ),
        ),
      );
      if (!modal) return panel;
      return h('div', {
        className: 'ghpm-modal-backdrop',
        role: 'presentation',
        onClick: event => {
          if (event && event.target === event.currentTarget && typeof onClose === 'function') onClose();
        },
      }, h('div', { className: 'ghpm-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('logs.title') },
        panel,
      ));
    }

    function ActionProgress({ t, label, progressId, progress }) {
      const live = useProgress(progressId);
      const current = progress || live;
      if (!current) {
        return h('div', { className: 'ghpm-action-progress', role: 'status', 'aria-live': 'polite' },
          h('span', { className: 'ghpm-action-progress-label' }, label || ''),
          h('div', { className: 'ghpm-progress', role: 'progressbar', 'aria-label': label || '', 'aria-valuemin': 0, 'aria-valuemax': 100 },
            h('div', { className: 'ghpm-progress-bar ghpm-progress-indeterminate' }),
          ),
        );
      }
      const steps = Array.isArray(current.steps) ? current.steps : [];
      const logs = Array.isArray(current.logs) ? current.logs : [];
      const percent = typeof current.percent === 'number' ? Math.max(0, Math.min(100, current.percent)) : 0;
      const title = current.title || label || '';
      return h('div', { className: 'ghpm-action-progress ghpm-progress-detailed', role: 'status', 'aria-live': 'polite' },
        h('div', { className: 'ghpm-progress-head' },
          h('span', { className: 'ghpm-action-progress-label' }, title),
          typeof current.speed === 'number' && current.speed > 0
            ? h('span', { className: 'ghpm-progress-speed' }, t('progress.speed') + ': ' + formatSpeed(current.speed))
            : null,
          h('span', { className: 'ghpm-progress-percent' }, String(percent) + t('progress.percent')),
        ),
        h('div', {
          className: 'ghpm-progress',
          role: 'progressbar',
          'aria-label': title,
          'aria-valuemin': 0,
          'aria-valuemax': 100,
          'aria-valuenow': percent,
        }, h('div', { className: 'ghpm-progress-bar', style: { width: String(percent) + '%' } })),
        steps.length > 0
          ? h('ol', { className: 'ghpm-progress-steps' },
              steps.map(step => h('li', {
                key: step.id,
                className: 'ghpm-progress-step ghpm-progress-step-' + step.status,
                'data-status': step.status,
              },
                h('span', { className: 'ghpm-progress-step-dot', 'aria-hidden': 'true' }),
                h('span', { className: 'ghpm-progress-step-label' }, step.label || step.id),
                step.detail ? h('span', { className: 'ghpm-progress-step-detail' }, step.detail) : null,
                h('span', { className: 'ghpm-progress-step-status' }, enumText(t, 'progress.step', step.status)),
              )),
            )
          : null,
        h('div', { className: 'ghpm-progress-log' },
          h('div', { className: 'ghpm-progress-log-head' },
            h('span', { className: 'ghpm-plan-subtitle' }, t('progress.log')),
            h('div', { className: 'ghpm-progress-log-actions' },
              current.logPath ? h('code', { className: 'ghpm-mono ghpm-progress-log-path' }, t('progress.logPath') + ': ' + current.logPath) : null,
              current.logPath ? h(LogButton, { t, logPath: current.logPath }) : null,
            ),
          ),
          logs.length > 0
            ? h('pre', { className: 'ghpm-progress-log-body', 'aria-label': t('progress.log') },
                (current.droppedLines > 0 ? t('progress.dropped') + '\n' : '') +
                logs.map(line => '[' + line.source + '] ' + line.text).join('\n'),
              )
            : h('p', { className: 'ghpm-note' }, t('progress.empty')),
        ),
      );
    }

    function LogButton({ t, logPath, label }) {
      const [open, setOpen] = useState(false);
      if (!logPath) return null;
      return h(React.Fragment, null,
        h('button', {
          type: 'button',
          className: 'ghpm-button ghpm-button-small',
          onClick: () => setOpen(value => !value),
          'aria-expanded': open ? 'true' : 'false',
        }, open ? t('logs.close') : (label || t('button.viewLog'))),
        open ? h(LogViewer, { t, initialPath: logPath, onClose: () => setOpen(false), modal: true }) : null,
      );
    }

    function ActionError({ t, error, onDismiss, onApproveBuilds, approveBusy }) {
      if (!error) return null;
      const code = readErrorCode(error) || t('common.unknown');
      const message = readErrorMessage(error) || t('common.unknown');
      const details = readErrorDetails(error);
      const pendingBuilds = details && Array.isArray(details.pendingBuilds)
        ? details.pendingBuilds.filter(item => typeof item === 'string')
        : [];
      const canAllow = details && details.canAllow === true;
      const nativeCode = details && typeof details.nativeCode === 'string' && details.nativeCode
        ? details.nativeCode
        : null;
      const logPath = details && typeof details.logPath === 'string' && details.logPath
        ? details.logPath
        : null;
      const rollback = details && typeof details.rollbackStatus === 'string' && details.rollbackStatus
        ? details.rollbackStatus
        : null;
      const rollbackMessage = details && typeof details.rollbackMessage === 'string' && details.rollbackMessage
        ? details.rollbackMessage
        : null;
      const originalError = details && typeof details.originalError === 'string' && details.originalError
        ? details.originalError
        : null;
      const restoreApplication = details && typeof details.restoreApplication === 'string' && details.restoreApplication
        ? details.restoreApplication
        : null;
      const expectedVersion = details && typeof details.expectedVersion === 'string' && details.expectedVersion
        ? details.expectedVersion
        : null;
      const restoredVersion = details && typeof details.restoredVersion === 'string' && details.restoredVersion
        ? details.restoredVersion
        : null;
      const rollbackExact = details && typeof details.rollbackExact === 'boolean' ? details.rollbackExact : null;
      const nativeState = details && details.nativeState !== null && details.nativeState !== undefined
        ? (typeof details.nativeState === 'string' ? details.nativeState : JSON.stringify(details.nativeState))
        : null;
      const rawDiagnostic = details
        ? (typeof details.diagnostic === 'string' ? details.diagnostic : details.diagnosticTail)
        : null;
      const diagnostic = typeof rawDiagnostic === 'string' && rawDiagnostic !== ''
        ? rawDiagnostic.slice(0, 1200)
        : null;
      const showApprove = code === 'BUILD_APPROVAL_REQUIRED' && pendingBuilds.length > 0 && typeof onApproveBuilds === 'function';
      const messageZh = error && typeof error.messageZh === 'string' && error.messageZh && error.messageZh !== message
        ? error.messageZh
        : null;
      return h('div', { className: 'ghpm-error-box ghpm-error-inline', role: 'alert' },
        h('div', { className: 'ghpm-error-line' },
          h('span', { className: 'ghpm-error-label' }, t('error.code') + ': '),
          h('code', { className: 'ghpm-mono ghpm-error-code' }, code),
        ),
        messageZh
          ? h('div', { className: 'ghpm-error-line' },
              h('span', { className: 'ghpm-error-label' }, t('error.message.zh') + ': '),
              h('span', null, messageZh),
            )
          : null,
        h('div', { className: 'ghpm-error-line' },
          h('span', { className: 'ghpm-error-label' }, t('error.message') + ': '),
          h('span', null, message),
        ),
        pendingBuilds.length > 0
          ? h('div', { className: 'ghpm-error-line' },
              t('error.pendingBuilds') + ': ',
              h('code', { className: 'ghpm-mono' }, pendingBuilds.join(', ')),
            )
          : null,
        showApprove
          ? h('div', { className: 'ghpm-error-approve' },
              h('p', { className: 'ghpm-note' }, t('error.approveBuilds.hint')),
              h('button', {
                type: 'button',
                className: 'ghpm-button ghpm-button-small ghpm-button-primary',
                disabled: approveBusy === true || pendingBuilds.length === 0,
                onClick: () => onApproveBuilds(pendingBuilds),
              }, t('error.approveBuilds')),
            )
          : null,
        canAllow ? h('p', { className: 'ghpm-note' }, t('error.canAllow')) : null,
        nativeCode
          ? h('div', { className: 'ghpm-error-line' },
              h('span', { className: 'ghpm-error-label' }, t('error.nativeCode') + ': '),
              h('code', { className: 'ghpm-mono' }, nativeCode),
            )
          : null,
        rollback
          ? h('div', { className: 'ghpm-error-line' },
              h('span', { className: 'ghpm-error-label' }, t('error.rollback') + ': '),
              h('code', { className: 'ghpm-mono' }, rollback),
            )
          : null,
        originalError
          ? h('div', { className: 'ghpm-error-line' },
              h('span', { className: 'ghpm-error-label' }, t('error.originalError') + ': '),
              h('code', { className: 'ghpm-mono' }, originalError),
            )
          : null,
        rollbackMessage
          ? h('div', { className: 'ghpm-error-line' },
              h('span', { className: 'ghpm-error-label' }, t('error.rollbackMessage') + ': '),
              h('span', null, rollbackMessage),
            )
          : null,
        rollbackExact !== null
          ? h('div', { className: 'ghpm-error-line' },
              h('span', { className: 'ghpm-error-label' }, t('error.rollbackExact') + ': '),
              h('span', null, t(rollbackExact ? 'update.plan.rollbackExact' : 'update.plan.rollbackBestEffort')),
            )
          : null,
        restoreApplication
          ? h('div', { className: 'ghpm-error-line' },
              h('span', { className: 'ghpm-error-label' }, t('error.restore') + ': '),
              h('code', { className: 'ghpm-mono' }, restoreApplication),
            )
          : null,
        expectedVersion
          ? h('div', { className: 'ghpm-error-line' },
              h('span', { className: 'ghpm-error-label' }, t('error.expectedVersion') + ': '),
              h('code', { className: 'ghpm-mono' }, expectedVersion),
            )
          : null,
        restoredVersion
          ? h('div', { className: 'ghpm-error-line' },
              h('span', { className: 'ghpm-error-label' }, t('error.restoredVersion') + ': '),
              h('code', { className: 'ghpm-mono' }, restoredVersion),
            )
          : null,
        nativeState
          ? h('div', { className: 'ghpm-error-line' },
              h('span', { className: 'ghpm-error-label' }, t('error.nativeState') + ': '),
              h('code', { className: 'ghpm-mono' }, nativeState),
            )
          : null,
        logPath
          ? h('div', { className: 'ghpm-error-line' },
              h('span', { className: 'ghpm-error-label' }, t('error.logPath') + ': '),
              h('code', { className: 'ghpm-mono' }, logPath),
            )
          : null,
        diagnostic
          ? h('div', { className: 'ghpm-error-line' },
              h('span', { className: 'ghpm-error-label' }, t('error.diagnostic') + ': '),
              h('pre', { className: 'ghpm-diagnostic' }, diagnostic),
            )
          : null,
        (onDismiss || logPath)
          ? h('div', { className: 'ghpm-error-actions' },
              logPath ? h(LogButton, { t, logPath }) : null,
              onDismiss
                ? h('button', {
                    type: 'button',
                    className: 'ghpm-button ghpm-button-small',
                    onClick: onDismiss,
                  }, t('button.close'))
                : null,
            )
          : null,
      );
    }

    function SuccessBox({ t, title, body, onClose }) {
      return h('div', { className: 'ghpm-success-box', role: 'status' },
        h('div', { className: 'ghpm-success-title' }, title),
        body ? h('p', { className: 'ghpm-success-body' }, body) : null,
        onClose
          ? h('button', {
              type: 'button',
              className: 'ghpm-button ghpm-button-small',
              onClick: onClose,
            }, t('button.close'))
          : null,
      );
    }

    function PlanActions({ t, busy, confirmLabel, cancelLabel, onConfirm, onCancel }) {
      return h('div', { className: 'ghpm-form-actions' },
        h('button', {
          type: 'button',
          className: 'ghpm-button',
          onClick: onCancel,
          disabled: busy === true,
        }, cancelLabel || t('button.cancel')),
        h('button', {
          type: 'button',
          className: 'ghpm-button ghpm-button-primary',
          onClick: onConfirm,
          disabled: busy === true,
        }, confirmLabel || t('button.confirm')),
      );
    }

    function ActionModal({ t, title, onClose, busy, wide = false, children }) {
      return h('div', {
        className: 'ghpm-modal-backdrop',
        role: 'presentation',
        onClick: event => {
          if (event && event.target === event.currentTarget && busy !== true && typeof onClose === 'function') onClose();
        },
      }, h('div', {
        className: 'ghpm-modal' + (wide ? ' ghpm-modal-wide' : ''),
        role: 'dialog',
        'aria-modal': 'true',
        'aria-label': title,
      },
        h('div', { className: 'ghpm-modal-head' },
          h('h4', { className: 'ghpm-section-title' }, title),
          h('button', {
            type: 'button',
            className: 'ghpm-button ghpm-button-small',
            onClick: onClose,
            disabled: busy === true,
          }, t('button.close')),
        ),
        children,
      ));
    }

    function FormField({ label, hint, wide = false, children }) {
      return h('label', { className: 'ghpm-form-field' + (wide ? ' ghpm-form-field-wide' : '') },
        h('span', { className: 'ghpm-form-label' }, label),
        children,
        hint ? h('span', { className: 'ghpm-form-hint' }, hint) : null,
      );
    }

    function CheckboxField({ label, checked, onChange, disabled = false }) {
      return h('label', { className: 'ghpm-checkbox-field' },
        h('input', {
          type: 'checkbox',
          checked,
          disabled,
          onChange: event => onChange(event.target.checked),
        }),
        h('span', null, label),
      );
    }

    function PlanTextList({ t, title, items, emptyLabel }) {
      const values = asArray(items).filter(item => item !== null && item !== undefined && item !== '');
      return h('div', { className: 'ghpm-plan-list' },
        h('div', { className: 'ghpm-plan-subtitle' }, title),
        values.length > 0
          ? h('ul', { className: 'ghpm-risk-list' },
              values.map((item, index) => h('li', { key: index }, String(item))),
            )
          : h('p', { className: 'ghpm-note' }, emptyLabel || t('common.none')),
      );
    }

    function ScriptRiskList({ t, title, scripts }) {
      const values = asArray(scripts);
      return h('div', { className: 'ghpm-plan-list' },
        h('div', { className: 'ghpm-plan-subtitle' }, title),
        values.length > 0
          ? h(React.Fragment, null,
              h('ul', { className: 'ghpm-risk-list' },
                values.map((script, index) => h('li', { key: index },
                  h('code', { className: 'ghpm-mono' }, script && script.name ? script.name : '—'),
                  script && script.command ? ' — ' + script.command : '',
                )),
              ),
              h('p', { className: 'ghpm-note' }, t('install.plan.scripts.note')),
            )
          : h('p', { className: 'ghpm-note' }, t('common.none')),
      );
    }

    function SummaryStrip({ t, summary }) {
      const items = [
        ['thirdParty', summary.thirdParty],
        ['githubSource', summary.withNativeGithubSource],
        ['sourceRecords', summary.sourceRecords],
        ['needingBackfill', summary.needingBackfill],
        ['updateEligible', summary.nativeUpdateEligible],
      ];
      return h('div', { className: 'ghpm-summary', role: 'group', 'aria-label': t('summary.label') },
        items.map(([key, value]) => h('div', { key, className: 'ghpm-summary-card' },
          h('div', { className: 'ghpm-summary-value' }, typeof value === 'number' ? String(value) : '—'),
          h('div', { className: 'ghpm-summary-label' }, t('summary.' + key)),
        )),
      );
    }

    function OperationItem({ t, operation }) {
      const status = enumText(t, 'opStatus', operation.status);
      const meta = [
        enumText(t, 'opKind', operation.kind),
        enumText(t, 'opPhase', operation.phase),
        formatTime(operation.createdAt),
      ].join(' · ');
      return h('li', { className: 'ghpm-op' },
        h(Badge, { tone: statusTone(operation.status) }, status),
        h('span', { className: 'ghpm-op-meta' }, meta),
        operation.error && operation.error.code
          ? h('code', { className: 'ghpm-mono ghpm-op-error' }, operation.error.code)
          : null,
      );
    }

    function InstallPlanView({ t, plan, busy, progressId, progress, onConfirm, onCancel, approveBuilds, onApproveBuildsChange }) {
      const pkg = plan && plan.package ? plan.package : {};
      const compatibility = plan && plan.compatibility ? plan.compatibility : null;
      const risks = asArray(plan && plan.riskList).map(risk =>
        risk && typeof risk === 'object' ? (risk.message || risk.id || '') : String(risk),
      );
      const warnings = asArray(plan && plan.warnings).map(warning => updateWarningText(t, String(warning)));
      const scripts = asArray(plan && plan.scriptRisks);
      const pendingBuilds = asArray(plan && plan.pendingBuilds).filter(item => typeof item === 'string' && item !== '');
      return h('div', { className: 'ghpm-inline-panel', role: 'region', 'aria-live': 'polite', 'aria-label': t('install.plan.title') },
        h('h4', { className: 'ghpm-section-title' }, t('install.plan.title')),
        h('dl', { className: 'ghpm-fields' },
          h(Field, { label: t('install.plan.package') }, pkg.name || '—'),
          h(Field, { label: t('install.plan.version') }, pkg.version || '—'),
          plan && plan.installSource === 'registry'
            ? h(React.Fragment, null,
                h(Field, { label: t('update.plan.registry'), mono: true }, plan.registry || t('common.default')),
                h(Field, { label: t('install.mode.label') }, t('install.mode.registry')),
              )
            : h(React.Fragment, null,
                h(Field, { label: t('install.plan.repo'), mono: true }, plan && plan.repo && plan.repo.canonicalRepoUrl ? plan.repo.canonicalRepoUrl : '—'),
                h(Field, { label: t('install.plan.commit'), mono: true }, plan && plan.commit ? plan.commit : '—'),
                h(Field, { label: t('install.plan.selector') }, selectorText(t, plan ? plan.selector : null)),
                h(Field, { label: t('install.plan.subdirectory') }, plan && plan.subdirectory ? plan.subdirectory : t('source.record.root')),
              ),
          h(Field, { label: t('install.plan.spec'), mono: true }, plan && plan.installSpec ? plan.installSpec : '—'),
          plan && plan.mirror
            ? h(Field, { label: t('install.plan.mirror') }, plan.mirror.name || plan.mirror.id || '—')
            : null,
          h(Field, { label: t('install.plan.compatibility') }, compatibility ? enumText(t, 'compatibility', compatibility.status) : '—'),
        ),
        h(PlanTextList, { t, title: t('install.plan.risks'), items: risks }),
        h(ScriptRiskList, { t, title: t('install.plan.scripts'), scripts }),
        pendingBuilds.length > 0
          ? h(PlanTextList, { t, title: t('install.plan.pendingBuilds'), items: pendingBuilds })
          : null,
        pendingBuilds.length > 0
          ? h('p', { className: 'ghpm-note' }, t('install.plan.pendingBuilds.note'))
          : null,
        pendingBuilds.length > 0 && typeof onApproveBuildsChange === 'function'
          ? h('div', { className: 'ghpm-form-field' },
              h(CheckboxField, {
                label: t('install.plan.approveBuilds'),
                checked: approveBuilds === true,
                onChange: onApproveBuildsChange,
                disabled: busy,
              }),
            )
          : null,
        warnings.length > 0
          ? h(PlanTextList, { t, title: t('install.plan.warnings'), items: warnings })
          : null,
        h('p', { className: 'ghpm-note' }, t('install.plan.trust')),
        busy ? h(ActionProgress, { t, label: t('progress.installConfirm'), progressId, progress }) : null,
        h(PlanActions, { t, busy, confirmLabel: t('button.confirmInstall'), onConfirm, onCancel }),
      );
    }

    function useGitHubVersionOptions(t, url, disabled) {
      const [options, setOptions] = useState(null);
      const [optionsForUrl, setOptionsForUrl] = useState('');
      const [optionsBusy, setOptionsBusy] = useState(false);
      const [optionsError, setOptionsError] = useState(null);
      const [optionsKind, setOptionsKind] = useState('branch');
      const [selectedValue, setSelectedValue] = useState('');
      const [manualCommit, setManualCommit] = useState('');

      useEffect(() => {
        if (options && url.trim() !== optionsForUrl) {
          setOptions(null);
          setSelectedValue('');
          setManualCommit('');
        }
      }, [url, options, optionsForUrl]);

      const selectorPayload = useCallback(() => {
        if (manualCommit.trim() !== '') return { refKind: 'commit', ref: manualCommit.trim() };
        if (!options) return {};
        if (optionsKind === 'branch') {
          return selectedValue === '' ? {} : { refKind: 'branch', ref: selectedValue };
        }
        if (optionsKind === 'tag') {
          return selectedValue === '' ? {} : { refKind: 'tag', ref: selectedValue };
        }
        if (optionsKind === 'release') {
          return selectedValue === '' ? {} : { refKind: 'release', ref: selectedValue };
        }
        return {};
      }, [manualCommit, options, optionsKind, selectedValue]);

      const identify = useCallback(async () => {
        const trimmed = url.trim();
        if (trimmed === '') return;
        setOptionsBusy(true);
        setOptionsError(null);
        try {
          const result = await callRpc('list-install-options', { url: trimmed });
          const branches = asArray(result && result.branches);
          const tags = asArray(result && result.tags);
          const releases = asArray(result && result.releases);
          setOptions({
            repo: result && result.repo ? result.repo : null,
            branches,
            tags,
            releases,
            npmPackage: result && result.npmPackage && typeof result.npmPackage === 'object' ? result.npmPackage : null,
            warnings: asArray(result && result.warnings).map(String),
          });
          setOptionsForUrl(trimmed);
          setManualCommit('');
          const firstKind = branches.length > 0 ? 'branch' : tags.length > 0 ? 'tag' : releases.length > 0 ? 'release' : 'branch';
          setOptionsKind(firstKind);
          setSelectedValue(firstKind === 'tag' ? (tags[0] && tags[0].name ? tags[0].name : '') : '');
        } catch (identifyError) {
          setOptions(null);
          setOptionsForUrl('');
          setOptionsError(identifyError);
        } finally {
          setOptionsBusy(false);
        }
      }, [url]);

      const chooseKind = useCallback(kind => {
        setOptionsKind(kind);
        if (!options) return;
        if (kind === 'tag') {
          const first = asArray(options.tags)[0];
          setSelectedValue(first && typeof first.name === 'string' ? first.name : '');
        } else {
          setSelectedValue('');
        }
      }, [options]);

      const reset = useCallback(() => {
        setOptions(null);
        setOptionsForUrl('');
        setOptionsError(null);
        setSelectedValue('');
        setManualCommit('');
      }, []);

      const optionKinds = [];
      if (options) {
        if (options.branches.length > 0) optionKinds.push('branch');
        if (options.tags.length > 0) optionKinds.push('tag');
        if (options.releases.length > 0) optionKinds.push('release');
      }
      const kindItems = options
        ? (optionsKind === 'branch' ? options.branches : optionsKind === 'tag' ? options.tags : options.releases)
        : [];
      const picker = options
        ? h('div', { className: 'ghpm-identify-result' },
            h('div', { className: 'ghpm-identify-repo' },
              h('span', { className: 'ghpm-form-label' }, t('install.identify.repo') + ': '),
              h('code', { className: 'ghpm-mono' }, options.repo && options.repo.canonicalRepoUrl ? options.repo.canonicalRepoUrl : url.trim()),
            ),
            options.npmPackage
              ? h('div', { className: 'ghpm-note', role: 'status' },
                  t('install.identify.npm')
                  + options.npmPackage.packageName + '@' + options.npmPackage.version
                  + ' (' + (options.npmPackage.registry || '') + ')',
                )
              : null,
            optionKinds.length > 0
              ? h('div', { className: 'ghpm-tabs ghpm-version-kinds', role: 'tablist', 'aria-label': t('install.identify.kind') },
                  optionKinds.map(kind => {
                    const count = kind === 'branch' ? options.branches.length : kind === 'tag' ? options.tags.length : options.releases.length;
                    return h('button', {
                      key: kind,
                      type: 'button',
                      role: 'tab',
                      className: 'ghpm-tab' + (optionsKind === kind ? ' ghpm-tab-active' : ''),
                      'aria-selected': optionsKind === kind ? 'true' : 'false',
                      onClick: () => chooseKind(kind),
                    }, enumText(t, 'selectorKind', kind) + ' (' + count + ')');
                  }),
                )
              : null,
            optionKinds.length > 0
              ? h(FormField, { label: t('install.identify.version'), wide: true },
                  h('select', {
                    className: 'ghpm-input',
                    value: selectedValue,
                    disabled: disabled === true,
                    onChange: event => setSelectedValue(event.target.value),
                  },
                    optionsKind === 'branch'
                      ? h('option', { value: '' },
                          t('install.identify.defaultBranch') + (options.repo && options.repo.defaultBranch ? ' (' + options.repo.defaultBranch + ')' : ''),
                        )
                      : null,
                    optionsKind === 'release'
                      ? h('option', { value: '' }, t('install.identify.latestRelease'))
                      : null,
                    optionsKind === 'tag' && kindItems.length === 0
                      ? h('option', { value: '' }, t('install.identify.chooseTag'))
                      : null,
                    kindItems.map(item => {
                      const value = optionsKind === 'release' ? item.tag : item.name;
                      const label = optionsKind === 'release'
                        ? item.tag + (item.name && item.name !== item.tag ? ' · ' + item.name : '') + (item.prerelease ? ' · ' + t('install.identify.prerelease') : '')
                        : item.name + (item.commit ? ' · ' + String(item.commit).slice(0, 10) : '');
                      return h('option', { key: value, value }, label);
                    }),
                  ),
                )
              : h('p', { className: 'ghpm-note' }, t('install.identify.empty')),
            h('details', { className: 'ghpm-mirror-advanced' },
              h('summary', null, t('install.identify.manual')),
              h('div', { className: 'ghpm-form-field' },
                h('input', {
                  type: 'text',
                  className: 'ghpm-input',
                  value: manualCommit,
                  placeholder: t('install.identify.manualPlaceholder'),
                  disabled: disabled === true,
                  autoComplete: 'off',
                  spellCheck: false,
                  onChange: event => setManualCommit(event.target.value),
                }),
                h('span', { className: 'ghpm-form-hint' }, t('install.identify.manualHint')),
              ),
            ),
            options.warnings.length > 0
              ? h('div', { className: 'ghpm-warning' },
                  t('install.identify.warnings') + ': ' + options.warnings.join('; '),
                )
              : null,
          )
        : null;

      return {
        options,
        optionsBusy,
        optionsError,
        identify,
        selectorPayload,
        reset,
        picker,
      };
    }

    function useRegistryVersionOptions(t, packageName, disabled) {
      const [options, setOptions] = useState(null);
      const [optionsForName, setOptionsForName] = useState('');
      const [optionsBusy, setOptionsBusy] = useState(false);
      const [optionsError, setOptionsError] = useState(null);
      const [selectedVersion, setSelectedVersion] = useState('');

      useEffect(() => {
        if (options && packageName.trim() !== optionsForName) {
          setOptions(null);
          setSelectedVersion('');
        }
      }, [packageName, options, optionsForName]);

      const identify = useCallback(async () => {
        const trimmed = packageName.trim();
        if (trimmed === '') return;
        setOptionsBusy(true);
        setOptionsError(null);
        try {
          const result = await callRpc('list-registry-options', { packageName: trimmed });
          const versions = asArray(result && result.versions);
          setOptions({
            packageName: result && result.packageName ? result.packageName : trimmed,
            registry: result && result.registry ? result.registry : null,
            latest: result && result.latest ? result.latest : null,
            versions,
          });
          setOptionsForName(trimmed);
          setSelectedVersion(result && result.latest ? result.latest : '');
        } catch (identifyError) {
          setOptions(null);
          setOptionsForName('');
          setOptionsError(identifyError);
        } finally {
          setOptionsBusy(false);
        }
      }, [packageName]);

      const reset = useCallback(() => {
        setOptions(null);
        setOptionsForName('');
        setOptionsError(null);
        setSelectedVersion('');
      }, []);

      const picker = options
        ? h('div', { className: 'ghpm-identify-result' },
            h('div', { className: 'ghpm-identify-repo' },
              h('span', { className: 'ghpm-form-label' }, t('install.identify.repo') + ': '),
              h('code', { className: 'ghpm-mono' }, options.packageName),
              options.registry ? h('span', { className: 'ghpm-note' }, ' · ' + options.registry) : null,
            ),
            options.versions.length > 0
              ? h(FormField, { label: t('install.registry.version'), wide: true },
                  h('select', {
                    className: 'ghpm-input',
                    value: selectedVersion,
                    disabled: disabled === true,
                    onChange: event => setSelectedVersion(event.target.value),
                  },
                    options.versions.map(version => h('option', { key: version.version, value: version.version },
                      version.version
                        + (version.tags && version.tags.length > 0 ? ' · ' + version.tags.join(', ') : '')
                        + (version.bundle ? '' : ' · ' + t('install.registry.notBundle'))
                        + (version.prerelease ? ' · ' + t('install.identify.prerelease') : '')
                        + (version.deprecated ? ' · ' + t('update.options.deprecated') : '')
                        + (version.incompatible ? ' · ' + t('update.options.incompatible') : ''),
                    )),
                  ),
                )
              : h('p', { className: 'ghpm-note' }, t('install.registry.noVersions')),
          )
        : null;

      return { options, optionsBusy, optionsError, selectedVersion, setSelectedVersion, identify, reset, picker };
    }

    function InstallPanel({ t, onClose, onDone, onBusyChange }) {
      const [mode, setMode] = useState('github');
      const [url, setUrl] = useState('');
      const [packageName, setPackageName] = useState('');
      const [subdirectory, setSubdirectory] = useState('');
      const [plan, setPlan] = useState(null);
      const [token, setToken] = useState(null);
      const [busy, setBusy] = useState(false);
      const [busyLabel, setBusyLabel] = useState('');
      const [error, setError] = useState(null);
      const [success, setSuccess] = useState(null);
      const [lastProgress, setLastProgress] = useState(null);
      const [ignoreCompatibility, setIgnoreCompatibility] = useState(false);
      const [progressId, setProgressId] = useState(null);
      const [approveBusy, setApproveBusy] = useState(false);
      const [approvePlanBuilds, setApprovePlanBuilds] = useState(false);
      const versionOptions = useGitHubVersionOptions(t, url, busy);
      const registryOptions = useRegistryVersionOptions(t, packageName, busy);

      useEffect(() => {
        if (typeof onBusyChange === 'function') onBusyChange(busy === true);
      }, [busy, onBusyChange]);
      useEffect(() => () => {
        if (typeof onBusyChange === 'function') onBusyChange(false);
      }, [onBusyChange]);

      const planPayload = useCallback(progressIdValue => {
        if (mode === 'registry') {
          const payload = { packageName: packageName.trim(), progressId: progressIdValue };
          if (registryOptions.selectedVersion !== '') payload.version = registryOptions.selectedVersion;
          if (ignoreCompatibility === true) payload.ignoreCompatibility = true;
          return payload;
        }
        const payload = { url: url.trim(), progressId: progressIdValue, ...versionOptions.selectorPayload() };
        if (subdirectory.trim() !== '') payload.subdirectory = subdirectory.trim();
        if (ignoreCompatibility === true) payload.ignoreCompatibility = true;
        return payload;
      }, [mode, packageName, registryOptions.selectedVersion, url, subdirectory, ignoreCompatibility, versionOptions.selectorPayload]);

      const canPrepare = mode === 'registry'
        ? packageName.trim() !== '' && !registryOptions.optionsBusy
        : url.trim() !== '' && !versionOptions.optionsBusy;

      const prepare = useCallback(async event => {
        if (event && typeof event.preventDefault === 'function') event.preventDefault();
        setError(null);
        setPlan(null);
        setToken(null);
        setLastProgress(null);
        setBusy(true);
        setBusyLabel(t('progress.installPlan'));
        const nextProgressId = newProgressId();
        setProgressId(nextProgressId);
        try {
          const result = await callRpc('plan-install', planPayload(nextProgressId));
          const snapshot = await callRpc('progress', { id: nextProgressId }).catch(() => null);
          if (snapshot) setLastProgress(snapshot);
          setPlan(result.plan);
          setToken(result.confirmationToken);
        } catch (planError) {
          const snapshot = await callRpc('progress', { id: nextProgressId }).catch(() => null);
          if (snapshot) setLastProgress(snapshot);
          setError(planError);
        } finally {
          setBusy(false);
          setBusyLabel('');
        }
      }, [planPayload, t]);

      const confirm = useCallback(async () => {
        if (!token) return;
        setError(null);
        setBusy(true);
        setBusyLabel(t('progress.installConfirm'));
        const nextProgressId = newProgressId();
        setProgressId(nextProgressId);
        try {
          const approvedForPlan = approvePlanBuilds === true && plan && Array.isArray(plan.pendingBuilds) && plan.pendingBuilds.length > 0
            ? plan.pendingBuilds.filter(item => typeof item === 'string' && item !== '')
            : [];
          const result = await callRpc('confirm-install', {
            token,
            progressId: nextProgressId,
            ...(ignoreCompatibility === true ? { ignoreCompatibility: true } : {}),
            ...(approvedForPlan.length > 0 ? { approvedBuilds: approvedForPlan } : {}),
          });
          const snapshot = await callRpc('progress', { id: nextProgressId }).catch(() => null);
          if (snapshot) setLastProgress(snapshot);
          setSuccess(result);
          setPlan(null);
          setToken(null);
          if (typeof onDone === 'function') onDone();
        } catch (confirmError) {
          const snapshot = await callRpc('progress', { id: nextProgressId }).catch(() => null);
          if (snapshot) setLastProgress(snapshot);
          setPlan(null);
          setToken(null);
          setError(confirmError);
          if (typeof onDone === 'function') onDone();
        } finally {
          setBusy(false);
          setBusyLabel('');
        }
      }, [token, ignoreCompatibility, approvePlanBuilds, plan, t, onDone]);

      const cancelPlan = useCallback(() => {
        setPlan(null);
        setToken(null);
        setError(null);
      }, []);

      const approveAndRetry = useCallback(async builds => {
        if (!Array.isArray(builds) || builds.length === 0) return;
        setError(null);
        setBusy(true);
        setApproveBusy(true);
        setBusyLabel(t('progress.installPlan'));
        const planProgressId = newProgressId();
        setProgressId(planProgressId);
        try {
          const replanned = await callRpc('plan-install', planPayload(planProgressId));
          setBusyLabel(t('progress.installConfirm'));
          const confirmProgressId = newProgressId();
          setProgressId(confirmProgressId);
          const result = await callRpc('confirm-install', {
            token: replanned.confirmationToken,
            progressId: confirmProgressId,
            approvedBuilds: builds,
            ...(ignoreCompatibility === true ? { ignoreCompatibility: true } : {}),
          });
          setSuccess(result);
          setPlan(null);
          setToken(null);
          if (typeof onDone === 'function') onDone();
        } catch (approveError) {
          const snapshot = await callRpc('progress', { id: confirmProgressId }).catch(() => null);
          if (snapshot) setLastProgress(snapshot);
          setPlan(null);
          setToken(null);
          setError(approveError);
          if (typeof onDone === 'function') onDone();
        } finally {
          setBusy(false);
          setApproveBusy(false);
          setBusyLabel('');
        }
      }, [planPayload, ignoreCompatibility, t, onDone]);

      const restartRequired = Boolean(success && success.restartRequired === true);

      if (success) {
        return h(ActionModal, { t, title: t('install.title'), onClose, busy: false, wide: true },
          h(SuccessBox, {
            t,
            title: t(restartRequired ? 'install.successRestart' : 'install.success'),
            body: t(restartRequired ? 'install.successRestartBody' : 'install.success.body'),
            onClose,
          }),
        );
      }

      const modeTabs = h('div', { className: 'ghpm-tabs ghpm-version-kinds', role: 'tablist', 'aria-label': t('install.mode.label') },
        h('button', {
          type: 'button', role: 'tab',
          className: 'ghpm-tab' + (mode === 'github' ? ' ghpm-tab-active' : ''),
          'aria-selected': mode === 'github' ? 'true' : 'false',
          onClick: () => { setMode('github'); setError(null); setPlan(null); setToken(null); },
        }, t('install.mode.github')),
        h('button', {
          type: 'button', role: 'tab',
          className: 'ghpm-tab' + (mode === 'registry' ? ' ghpm-tab-active' : ''),
          'aria-selected': mode === 'registry' ? 'true' : 'false',
          onClick: () => { setMode('registry'); setError(null); setPlan(null); setToken(null); },
        }, t('install.mode.registry')),
      );

      const githubForm = h('div', { className: 'ghpm-form-grid' },
        h('div', { className: 'ghpm-form-field ghpm-form-field-wide' },
          h('span', { className: 'ghpm-form-label' }, t('install.url')),
          h('div', { className: 'ghpm-inline-row' },
            h('input', {
              type: 'url',
              className: 'ghpm-input',
              value: url,
              placeholder: t('install.url.placeholder'),
              required: true,
              disabled: busy,
              autoComplete: 'off',
              spellCheck: false,
              onChange: event => setUrl(event.target.value),
            }),
            h('button', {
              type: 'button',
              className: 'ghpm-button',
              onClick: versionOptions.identify,
              disabled: busy || versionOptions.optionsBusy || url.trim() === '',
            }, versionOptions.optionsBusy ? t('install.identify.busy') : t('install.identify')),
          ),
          h('span', { className: 'ghpm-form-hint' }, t('install.identify.hint')),
        ),
      );

      const registryForm = h('div', { className: 'ghpm-form-grid' },
        h('div', { className: 'ghpm-form-field ghpm-form-field-wide' },
          h('span', { className: 'ghpm-form-label' }, t('install.registry.packageName')),
          h('div', { className: 'ghpm-inline-row' },
            h('input', {
              type: 'text',
              className: 'ghpm-input',
              value: packageName,
              placeholder: t('install.registry.placeholder'),
              required: true,
              disabled: busy,
              autoComplete: 'off',
              spellCheck: false,
              onChange: event => setPackageName(event.target.value),
            }),
            h('button', {
              type: 'button',
              className: 'ghpm-button',
              onClick: registryOptions.identify,
              disabled: busy || registryOptions.optionsBusy || packageName.trim() === '',
            }, registryOptions.optionsBusy ? t('install.identify.busy') : t('install.identify')),
          ),
          h('span', { className: 'ghpm-form-hint' }, t('install.registry.hint')),
        ),
      );

      return h(ActionModal, { t, title: t('install.title'), onClose, busy, wide: true },
        h('p', { className: 'ghpm-note' }, t('install.intro')),
        modeTabs,
        error ? h(ActionError, { t, error, onDismiss: () => setError(null), onApproveBuilds: approveAndRetry, approveBusy }) : null,
        !busy && !plan && lastProgress && lastProgress.status === 'failed'
          ? h('div', { className: 'ghpm-action-panel ghpm-last-progress' },
              h('h4', { className: 'ghpm-section-title' }, t('progress.title')),
              h(ActionProgress, { t, label: lastProgress.title || busyLabel, progressId, progress: lastProgress }),
            )
          : null,
        plan
          ? h(InstallPlanView, { t, plan, busy, progressId, onConfirm: confirm, onCancel: cancelPlan, approveBuilds: approvePlanBuilds, onApproveBuildsChange: setApprovePlanBuilds })
          : h('form', { className: 'ghpm-form', onSubmit: prepare },
              mode === 'registry' ? registryForm : githubForm,
              mode === 'registry'
                ? (registryOptions.optionsError ? h(ActionError, { t, error: registryOptions.optionsError }) : registryOptions.picker)
                : (versionOptions.optionsError ? h(ActionError, { t, error: versionOptions.optionsError }) : versionOptions.picker),
              mode === 'github'
                ? h('div', { className: 'ghpm-form-grid' },
                    h(FormField, { label: t('install.subdirectory'), wide: true },
                      h('input', {
                        type: 'text',
                        className: 'ghpm-input',
                        value: subdirectory,
                        placeholder: t('install.subdirectory.placeholder'),
                        disabled: busy,
                        autoComplete: 'off',
                        spellCheck: false,
                        onChange: event => setSubdirectory(event.target.value),
                      }),
                    ),
                  )
                : null,
              h('div', { className: 'ghpm-form-field ghpm-form-field-wide' },
                h(CheckboxField, {
                  label: t('install.ignoreCompatibility'),
                  checked: ignoreCompatibility,
                  onChange: setIgnoreCompatibility,
                  disabled: busy,
                }),
                h('span', { className: 'ghpm-form-hint' }, t('install.ignoreCompatibility.hint')),
              ),
              busy ? h(ActionProgress, { t, label: busyLabel, progressId }) : null,
              h('div', { className: 'ghpm-form-actions' },
                h('button', {
                  type: 'button',
                  className: 'ghpm-button',
                  onClick: onClose,
                  disabled: busy,
                }, t('button.cancel')),
                h('button', {
                  type: 'submit',
                  className: 'ghpm-button ghpm-button-primary',
                  disabled: busy || !canPrepare,
                }, t('button.checkRepo')),
              ),
            ),
      );
    }

    function BackfillPlanView({ t, plan, busy, progressId, onConfirm, onCancel }) {
      const verification = plan && plan.verification ? plan.verification : {};
      const warnings = asArray(plan && plan.warnings).map(String);
      return h('div', { className: 'ghpm-inline-panel', role: 'region', 'aria-live': 'polite', 'aria-label': t('backfill.plan.title') },
        h('h4', { className: 'ghpm-section-title' }, t('backfill.plan.title')),
        h('dl', { className: 'ghpm-fields' },
          h(Field, { label: t('backfill.plan.repo'), mono: true }, plan && plan.repo ? plan.repo.canonicalRepoUrl : '—'),
          h(Field, { label: t('install.plan.selector') }, selectorText(t, plan ? plan.selector : null)),
          h(Field, { label: t('source.record.subdirectory') }, plan && plan.subdirectory ? plan.subdirectory : t('source.record.root')),
          h(Field, { label: t('backfill.plan.commit'), mono: true }, plan && plan.commit ? plan.commit : '—'),
          h(Field, { label: t('backfill.plan.installed') }, plan ? plan.installedVersion : '—'),
          h(Field, { label: t('backfill.plan.candidate') }, plan ? plan.candidateVersion : '—'),
          h(Field, { label: t('backfill.plan.match') }, yesNo(t, plan ? plan.versionMatches : null)),
          h(Field, { label: t('backfill.plan.method') }, enumText(t, 'verificationMethod', verification.matchedBy)),
          h(Field, { label: t('source.record.verification.ref'), mono: true }, refText(t, verification.refKind, verification.ref)),
        ),
        warnings.length > 0
          ? h(PlanTextList, { t, title: t('backfill.plan.warnings'), items: warnings })
          : null,
        busy ? h(ActionProgress, { t, label: t('progress.sourceConfirm'), progressId }) : null,
        h(PlanActions, { t, busy, confirmLabel: t('button.confirmSource'), onConfirm, onCancel }),
      );
    }

    function BackfillAction({ t, entry, source, onDone }) {
      const [open, setOpen] = useState(false);
      const [url, setUrl] = useState('');
      const [subdirectory, setSubdirectory] = useState('');
      const [allowMismatch, setAllowMismatch] = useState(false);
      const [plan, setPlan] = useState(null);
      const [token, setToken] = useState(null);
      const [busy, setBusy] = useState(false);
      const [busyLabel, setBusyLabel] = useState('');
      const [error, setError] = useState(null);
      const [success, setSuccess] = useState(null);
      const [progressId, setProgressId] = useState(null);
      const [lastProgress, setLastProgress] = useState(null);
      const versionOptions = useGitHubVersionOptions(t, url, busy);

      const close = useCallback(() => {
        if (busy) return;
        setOpen(false);
        setPlan(null);
        setToken(null);
        setError(null);
        setSuccess(null);
        setBusyLabel('');
        setAllowMismatch(false);
        setSubdirectory('');
        setLastProgress(null);
        versionOptions.reset();
      }, [busy, versionOptions.reset]);

      const preferredUrl = source && typeof source.canonicalRepoUrl === 'string' && source.canonicalRepoUrl
        ? source.canonicalRepoUrl
        : entry && typeof entry.githubSourceUrl === 'string' && entry.githubSourceUrl
          ? entry.githubSourceUrl
          : entry && entry.suggestedRepository && typeof entry.suggestedRepository.url === 'string'
            ? entry.suggestedRepository.url
            : '';
      const preferredSubdirectory = source
        ? (typeof source.subdirectory === 'string' ? source.subdirectory : '')
        : entry && typeof entry.nativeGithubSubdirectory === 'string'
          ? entry.nativeGithubSubdirectory
          : '';

      const openForm = useCallback(() => {
        setUrl(preferredUrl);
        setSubdirectory(preferredSubdirectory);
        setAllowMismatch(false);
        setError(null);
        setSuccess(null);
        setPlan(null);
        setToken(null);
        setLastProgress(null);
        setOpen(true);
      }, [preferredUrl, preferredSubdirectory]);

      const prepare = useCallback(async event => {
        if (event && typeof event.preventDefault === 'function') event.preventDefault();
        if (!entry) return;
        setError(null);
        setPlan(null);
        setToken(null);
        setLastProgress(null);
        setBusy(true);
        setBusyLabel(t('progress.sourcePlan'));
        const nextProgressId = newProgressId();
        setProgressId(nextProgressId);
        try {
          const payload = {
            bundleName: entry.name,
            url: url.trim(),
            allowVersionMismatch: allowMismatch === true,
            progressId: nextProgressId,
            ...versionOptions.selectorPayload(),
          };
          if (subdirectory.trim() !== '') payload.subdirectory = subdirectory.trim();
          const result = await callRpc('plan-backfill', payload);
          const snapshot = await callRpc('progress', { id: nextProgressId }).catch(() => null);
          if (snapshot) setLastProgress(snapshot);
          setPlan(result.plan);
          setToken(result.confirmationToken);
        } catch (planError) {
          const snapshot = await callRpc('progress', { id: nextProgressId }).catch(() => null);
          if (snapshot) setLastProgress(snapshot);
          setError(planError);
        } finally {
          setBusy(false);
          setBusyLabel('');
        }
      }, [entry, url, subdirectory, allowMismatch, versionOptions.selectorPayload, t]);

      const confirm = useCallback(async () => {
        if (!token) return;
        setError(null);
        setBusy(true);
        setBusyLabel(t('progress.sourceConfirm'));
        const nextProgressId = newProgressId();
        setProgressId(nextProgressId);
        try {
          const result = await callRpc('confirm-backfill', { token, progressId: nextProgressId });
          const snapshot = await callRpc('progress', { id: nextProgressId }).catch(() => null);
          if (snapshot) setLastProgress(snapshot);
          setSuccess(result);
          setPlan(null);
          setToken(null);
          if (typeof onDone === 'function') onDone();
        } catch (confirmError) {
          const snapshot = await callRpc('progress', { id: nextProgressId }).catch(() => null);
          if (snapshot) setLastProgress(snapshot);
          setPlan(null);
          setToken(null);
          setError(confirmError);
          if (typeof onDone === 'function') onDone();
        } finally {
          setBusy(false);
          setBusyLabel('');
        }
      }, [token, t, onDone]);

      const cancelPlan = useCallback(() => {
        setPlan(null);
        setToken(null);
        setError(null);
      }, []);

      if (!entry) return null;
      const linkable = entry.installed === true && entry.official !== true && entry.name !== SELF_NAME;
      if (!linkable) return null;
      const hasCurrentSource = Boolean(source || entry.hasGithubSource === true);
      const label = hasCurrentSource ? t('button.changeSource') : t('button.setSource');
      return h('div', { className: 'ghpm-inline-action' },
        h('button', {
          type: 'button',
          className: 'ghpm-button ghpm-button-small',
          onClick: openForm,
          'aria-label': label + ' ' + entry.name,
        }, label),
        open
          ? h(ActionModal, { t, title: label + ' · ' + entry.name, onClose: close, busy, wide: true },
              success
                ? h(SuccessBox, {
                    t,
                    title: t('backfill.success'),
                    body: t('backfill.success.body'),
                    onClose: close,
                  })
                : h(React.Fragment, null,
                    h('p', { className: 'ghpm-note' }, t('backfill.intro')),
                    error ? h(ActionError, { t, error, onDismiss: () => setError(null) }) : null,
                    plan
                      ? h(BackfillPlanView, { t, plan, busy, progressId, onConfirm: confirm, onCancel: cancelPlan })
                      : h('form', { className: 'ghpm-form', onSubmit: prepare },
                          h('div', { className: 'ghpm-form-grid' },
                            h('div', { className: 'ghpm-form-field ghpm-form-field-wide' },
                              h('span', { className: 'ghpm-form-label' }, t('backfill.url')),
                              h('div', { className: 'ghpm-inline-row' },
                                h('input', {
                                  type: 'url',
                                  className: 'ghpm-input',
                                  value: url,
                                  placeholder: t('backfill.url.placeholder'),
                                  required: true,
                                  disabled: busy,
                                  autoComplete: 'off',
                                  spellCheck: false,
                                  onChange: event => setUrl(event.target.value),
                                }),
                                h('button', {
                                  type: 'button',
                                  className: 'ghpm-button',
                                  onClick: versionOptions.identify,
                                  disabled: busy || versionOptions.optionsBusy || url.trim() === '',
                                }, versionOptions.optionsBusy ? t('install.identify.busy') : t('install.identify')),
                              ),
                              h('span', { className: 'ghpm-form-hint' }, t('install.identify.hint')),
                            ),
                          ),
                          versionOptions.optionsError ? h(ActionError, { t, error: versionOptions.optionsError }) : null,
                          versionOptions.picker,
                          h('div', { className: 'ghpm-form-grid' },
                            h(FormField, { label: t('install.subdirectory'), wide: true },
                              h('input', {
                                type: 'text',
                                className: 'ghpm-input',
                                value: subdirectory,
                                placeholder: t('install.subdirectory.placeholder'),
                                disabled: busy,
                                autoComplete: 'off',
                                spellCheck: false,
                                onChange: event => setSubdirectory(event.target.value),
                              }),
                            ),
                            h('div', { className: 'ghpm-form-field ghpm-form-field-wide' },
                              h(CheckboxField, {
                                label: t('backfill.allowMismatch'),
                                checked: allowMismatch,
                                onChange: setAllowMismatch,
                                disabled: busy,
                              }),
                            ),
                          ),
                          busy ? h(ActionProgress, { t, label: busyLabel, progressId }) : null,
                          (!busy && !error && lastProgress && lastProgress.status === 'failed'
                            ? h('div', { className: 'ghpm-last-progress' },
                                h(ActionProgress, { t, label: lastProgress.title || '', progressId, progress: lastProgress }),
                              )
                            : null),
                          h('div', { className: 'ghpm-form-actions' },
                            h('button', {
                              type: 'button',
                              className: 'ghpm-button',
                              onClick: close,
                              disabled: busy,
                            }, t('button.cancel')),
                            h('button', {
                              type: 'submit',
                              className: 'ghpm-button ghpm-button-primary',
                              disabled: busy || versionOptions.optionsBusy || url.trim() === '',
                            }, t('button.checkRepo')),
                          ),
                        ),
                  ),
            )
          : null,
      );
    }

    function UpdatePlanView({ t, plan, busy, progressId, onConfirm, onCancel, approveBuilds, onApproveBuildsChange, onBack }) {
      const kind = plan ? plan.updateKind : null;
      const githubKind = kind === 'git' || kind === 'github';
      const warnings = asArray(plan && plan.warnings).map(String);
      const scripts = asArray(plan && plan.scriptRisks);
      const pendingBuilds = asArray(plan && plan.pendingBuilds).filter(item => typeof item === 'string' && item !== '');
      const compatibility = plan && plan.compatibility ? plan.compatibility : null;
      const sourceOrigin = plan && plan.sourceOrigin ? plan.sourceOrigin : null;
      const installedSource = plan && typeof plan.installedSource === 'string' && plan.installedSource
        ? plan.installedSource
        : null;
      const rollbackSource = plan && typeof plan.rollbackSource === 'string' && plan.rollbackSource
        ? plan.rollbackSource
        : null;
      const rollbackExact = Boolean(plan && plan.rollbackExact === true);
      const risks = asArray(plan && plan.riskList).map(risk =>
        risk && typeof risk === 'object' ? (risk.message || risk.id || '') : String(risk),
      );
      return h('div', { className: 'ghpm-inline-panel', role: 'region', 'aria-live': 'polite', 'aria-label': t('update.plan.title') },
        h('h4', { className: 'ghpm-section-title' }, t('update.plan.title')),
        h('dl', { className: 'ghpm-fields' },
          h(Field, { label: t('update.plan.from') }, plan ? plan.fromVersion : '—'),
          h(Field, { label: t('update.plan.to') }, plan ? plan.toVersion : '—'),
          h(Field, { label: t('update.plan.kind') }, enumText(t, 'updateKind', kind)),
          kind === 'registry'
            ? null
            : h(Field, { label: t('install.plan.selector') }, selectorText(t, plan ? plan.selector : null)),
          sourceOrigin
            ? h(Field, { label: t('update.plan.sourceOrigin') }, enumText(t, 'sourceOrigin', sourceOrigin))
            : null,
          installedSource
            ? h(Field, { label: t('update.plan.installedSource'), mono: true }, installedSource)
            : null,
          kind === 'registry'
            ? h(Field, { label: t('update.plan.registry'), mono: true }, plan && plan.registry ? plan.registry : t('common.default'))
            : h(React.Fragment, null,
                h(Field, { label: t('update.plan.repo'), mono: true }, plan && plan.repo ? plan.repo.canonicalRepoUrl : '—'),
                h(Field, { label: t('update.plan.commit'), mono: true }, plan && plan.commit ? plan.commit : '—'),
                h(Field, { label: t('update.plan.subdirectory') }, plan && plan.subdirectory ? plan.subdirectory : t('source.record.root')),
                h(Field, { label: t('update.plan.spec'), mono: true }, plan && plan.installSpec ? plan.installSpec : '—'),
                plan && plan.mirror
                  ? h(Field, { label: t('update.plan.mirror') }, plan.mirror.name || plan.mirror.id || '—')
                  : null,
                h(Field, { label: t('update.plan.compatibility') }, compatibility ? enumText(t, 'compatibility', compatibility.status) : '—'),
                rollbackSource
                  ? h(Field, { label: t('update.plan.rollback'), mono: true },
                      rollbackSource + ' · ' + t(rollbackExact ? 'update.plan.rollbackExact' : 'update.plan.rollbackBestEffort'),
                    )
                  : null,
              ),
        ),
        githubKind
          ? h(PlanTextList, { t, title: t('update.plan.risks'), items: risks })
          : null,
        githubKind ? h(ScriptRiskList, { t, title: t('update.plan.scripts'), scripts }) : null,
        warnings.length > 0
          ? h(PlanTextList, { t, title: t('update.plan.warnings'), items: warnings })
          : null,
        pendingBuilds.length > 0
          ? h(PlanTextList, { t, title: t('install.plan.pendingBuilds'), items: pendingBuilds })
          : null,
        pendingBuilds.length > 0
          ? h('p', { className: 'ghpm-note' }, t('install.plan.pendingBuilds.note'))
          : null,
        pendingBuilds.length > 0 && typeof onApproveBuildsChange === 'function'
          ? h('div', { className: 'ghpm-form-field' },
              h(CheckboxField, {
                label: t('install.plan.approveBuilds'),
                checked: approveBuilds === true,
                onChange: onApproveBuildsChange,
                disabled: busy,
              }),
            )
          : null,
        h('p', { className: 'ghpm-note' }, t('update.plan.trust')),
        busy ? h(ActionProgress, { t, label: t('progress.updateConfirm'), progressId }) : null,
        h(PlanActions, { t, busy, confirmLabel: t('button.confirmUpdate'), cancelLabel: t('update.options.back'), onConfirm, onCancel: onBack || onCancel }),
      );
    }

    function UpdateAction({ t, entry, source = null, onDone, mirrors = [] }) {
      const [open, setOpen] = useState(false);
      const [busy, setBusy] = useState(false);
      const [busyLabel, setBusyLabel] = useState('');
      const [plan, setPlan] = useState(null);
      const [token, setToken] = useState(null);
      const [error, setError] = useState(null);
      const [success, setSuccess] = useState(null);
      const [progressId, setProgressId] = useState(null);
      const [installSource, setInstallSource] = useState('release');
      const [targetMode, setTargetMode] = useState('github');
      const [url, setUrl] = useState('');
      const [subdirectory, setSubdirectory] = useState('');
      const [selectedVersion, setSelectedVersion] = useState('');
      const [ignoreCompatibility, setIgnoreCompatibility] = useState(false);
      const [targets, setTargets] = useState(null);
      const [targetsBusy, setTargetsBusy] = useState(false);
      const [targetsError, setTargetsError] = useState(null);
      const [approveBusy, setApproveBusy] = useState(false);
      const [approvePlanBuilds, setApprovePlanBuilds] = useState(false);
      const [lastProgress, setLastProgress] = useState(null);
      const entryName = entry ? entry.name : null;
      const [loadTargetsKey, setLoadTargetsKey] = useState(0);
      const versionOptions = useGitHubVersionOptions(t, url, busy);

      const preferredUrl = source && typeof source.canonicalRepoUrl === 'string' && source.canonicalRepoUrl
        ? source.canonicalRepoUrl
        : entry && typeof entry.githubSourceUrl === 'string' && entry.githubSourceUrl
          ? entry.githubSourceUrl
          : entry && entry.suggestedRepository && typeof entry.suggestedRepository.url === 'string'
            ? entry.suggestedRepository.url
            : '';
      const preferredSubdirectory = source
        ? (typeof source.subdirectory === 'string' ? source.subdirectory : '')
        : entry && typeof entry.nativeGithubSubdirectory === 'string'
          ? entry.nativeGithubSubdirectory
          : '';

      useEffect(() => {
        if (!open || !entryName) return undefined;
        let cancelled = false;
        setTargetsBusy(true);
        setTargetsError(null);
        callRpc('list-update-targets', { bundleName: entryName }).then(result => {
          if (!cancelled) setTargets(result);
        }).catch(loadError => {
          if (!cancelled) setTargetsError(loadError);
        }).finally(() => {
          if (!cancelled) setTargetsBusy(false);
        });
        return () => {
          cancelled = true;
        };
      }, [open, entryName, loadTargetsKey]);

      const sourceVersions = useMemo(() => {
        if (!targets) return [];
        if (installSource === 'release') {
          return targets.release && Array.isArray(targets.release.versions) ? targets.release.versions : [];
        }
        if (installSource === 'source') {
          return targets.source && Array.isArray(targets.source.versions) ? targets.source.versions : [];
        }
        return targets.registry && Array.isArray(targets.registry.versions) ? targets.registry.versions : [];
      }, [targets, installSource]);

      useEffect(() => {
        setSelectedVersion('');
      }, [installSource]);

      const openModal = useCallback(() => {
        setTargetMode('github');
        setUrl(preferredUrl);
        setSubdirectory(preferredSubdirectory);
        setInstallSource('release');
        setError(null);
        setSuccess(null);
        setPlan(null);
        setToken(null);
        setLastProgress(null);
        setApprovePlanBuilds(false);
        versionOptions.reset();
        setOpen(true);
      }, [preferredUrl, preferredSubdirectory, versionOptions.reset]);

      const closeModal = useCallback(() => {
        if (busy) return;
        setOpen(false);
        setPlan(null);
        setToken(null);
        setError(null);
        setSuccess(null);
        setLastProgress(null);
        versionOptions.reset();
      }, [busy, versionOptions.reset]);

      const start = useCallback(async () => {
        if (!entry) return;
        setError(null);
        setSuccess(null);
        setPlan(null);
        setToken(null);
        setLastProgress(null);
        setBusy(true);
        setBusyLabel(t('progress.updatePlan'));
        const nextProgressId = newProgressId();
        setProgressId(nextProgressId);
        try {
          const payload = targetMode === 'registry'
            ? { bundleName: entry.name, installSource: 'registry', progressId: nextProgressId }
            : {
                bundleName: entry.name,
                installSource,
                progressId: nextProgressId,
                url: url.trim(),
                ...versionOptions.selectorPayload(),
              };
          if (targetMode !== 'registry' && subdirectory.trim() !== '') payload.subdirectory = subdirectory.trim();
          if (selectedVersion !== '' && targetMode === 'registry') payload.version = selectedVersion;
          if (ignoreCompatibility === true) payload.ignoreCompatibility = true;
          const result = await callRpc('plan-update', payload);
          const snapshot = await callRpc('progress', { id: nextProgressId }).catch(() => null);
          if (snapshot) setLastProgress(snapshot);
          setPlan(result.plan);
          setToken(result.confirmationToken);
        } catch (planError) {
          const snapshot = await callRpc('progress', { id: nextProgressId }).catch(() => null);
          if (snapshot) setLastProgress(snapshot);
          setError(planError);
        } finally {
          setBusy(false);
          setBusyLabel('');
        }
      }, [entry, targetMode, installSource, selectedVersion, url, subdirectory, ignoreCompatibility, versionOptions.selectorPayload, t]);

      const confirm = useCallback(async () => {
        if (!token) return;
        setError(null);
        setBusy(true);
        setBusyLabel(t('progress.updateConfirm'));
        const nextProgressId = newProgressId();
        setProgressId(nextProgressId);
        try {
          const approvedForPlan = approvePlanBuilds === true && plan && Array.isArray(plan.pendingBuilds) && plan.pendingBuilds.length > 0
            ? plan.pendingBuilds.filter(item => typeof item === 'string' && item !== '')
            : [];
          const result = await callRpc('confirm-update', {
            token,
            progressId: nextProgressId,
            ...(ignoreCompatibility === true ? { ignoreCompatibility: true } : {}),
            ...(approvedForPlan.length > 0 ? { approvedBuilds: approvedForPlan } : {}),
          });
          const snapshot = await callRpc('progress', { id: nextProgressId }).catch(() => null);
          if (snapshot) setLastProgress(snapshot);
          setSuccess(result.update);
          setPlan(null);
          setToken(null);
          if (typeof onDone === 'function') onDone();
        } catch (confirmError) {
          const snapshot = await callRpc('progress', { id: nextProgressId }).catch(() => null);
          if (snapshot) setLastProgress(snapshot);
          setPlan(null);
          setToken(null);
          setError(confirmError);
        } finally {
          setBusy(false);
          setBusyLabel('');
        }
      }, [token, ignoreCompatibility, approvePlanBuilds, plan, t, onDone]);

      const backToOptions = useCallback(() => {
        setPlan(null);
        setToken(null);
        setError(null);
      }, []);

      const approveAndRetry = useCallback(async builds => {
        if (!Array.isArray(builds) || builds.length === 0) return;
        setError(null);
        setSuccess(null);
        setBusy(true);
        setApproveBusy(true);
        setBusyLabel(t('progress.updatePlan'));
        const planProgressId = newProgressId();
        setProgressId(planProgressId);
        try {
          const planPayload = targetMode === 'registry'
            ? { bundleName: entry.name, installSource: 'registry', progressId: planProgressId }
            : {
                bundleName: entry.name,
                installSource,
                progressId: planProgressId,
                url: url.trim(),
                ...versionOptions.selectorPayload(),
              };
          if (targetMode !== 'registry' && subdirectory.trim() !== '') planPayload.subdirectory = subdirectory.trim();
          if (selectedVersion !== '' && targetMode === 'registry') planPayload.version = selectedVersion;
          if (ignoreCompatibility === true) planPayload.ignoreCompatibility = true;
          const replanned = await callRpc('plan-update', planPayload);
          setBusyLabel(t('progress.updateConfirm'));
          const confirmProgressId = newProgressId();
          setProgressId(confirmProgressId);
          const result = await callRpc('confirm-update', {
            token: replanned.confirmationToken,
            progressId: confirmProgressId,
            approvedBuilds: builds,
            ...(ignoreCompatibility === true ? { ignoreCompatibility: true } : {}),
          });
          setSuccess(result.update);
          setPlan(null);
          setToken(null);
          if (typeof onDone === 'function') onDone?.();
        } catch (approveError) {
          const snapshot = await callRpc('progress', { id: confirmProgressId }).catch(() => null);
          if (snapshot) setLastProgress(snapshot);
          setPlan(null);
          setToken(null);
          setError(approveError);
        } finally {
          setBusy(false);
          setApproveBusy(false);
          setBusyLabel('');
        }
      }, [entry, targetMode, installSource, selectedVersion, url, subdirectory, ignoreCompatibility, versionOptions.selectorPayload, t, onDone]);

      const restartRequired = Boolean(success && success.restartRequired === true);
      if (!entry) return null;

      const enabledMirrors = asArray(mirrors).filter(mirror => mirror && mirror.enabled === true);

      const registryAvailable = Boolean(targets && targets.registry && targets.registry.available);
      const optionsBody = h('div', { className: 'ghpm-form' },
        h('div', { className: 'ghpm-form-grid' },
          h(FormField, { label: t('update.options.target') },
            h('select', {
              className: 'ghpm-input',
              value: targetMode,
              disabled: busy,
              onChange: event => setTargetMode(event.target.value),
            },
              h('option', { value: 'github' }, t('update.options.target.github')),
              registryAvailable
                ? h('option', { value: 'registry' }, t('update.options.target.registry'))
                : null,
            ),
          ),
        ),
        targetMode === 'registry'
          ? h(React.Fragment, null,
              h(FormField, { label: t('update.options.version') },
                h('select', {
                  className: 'ghpm-input',
                  value: selectedVersion,
                  disabled: busy || targetsBusy,
                  onChange: event => setSelectedVersion(event.target.value),
                },
                  h('option', { value: '' }, t('update.options.version.auto')),
                  sourceVersions.map(version => h('option', { key: version.value, value: version.value },
                    version.value
                      + (version.prerelease ? ' · ' + t('update.options.prerelease') : '')
                      + (version.incompatible ? ' · ' + t('update.options.incompatible') : '')
                      + (version.deprecated ? ' · ' + t('update.options.deprecated') : '')
                      + (targets && targets.installedVersion === version.value ? ' · ' + t('update.options.installed') : ''),
                  )),
                ),
              ),
              targetsBusy ? h('p', { className: 'ghpm-note' }, t('update.options.loadingTargets')) : null,
              targetsError ? h(ActionError, { t, error: targetsError }) : null,
              !targetsBusy && !targetsError && sourceVersions.length === 0
                ? h('p', { className: 'ghpm-note' }, t('update.options.noVersions'))
                : null,
            )
          : h(React.Fragment, null,
              h('div', { className: 'ghpm-form-grid' },
                h(FormField, { label: t('update.options.source') },
                  h('select', {
                    className: 'ghpm-input',
                    value: installSource,
                    disabled: busy,
                    onChange: event => setInstallSource(event.target.value),
                  },
                    h('option', { value: 'release' }, t('update.options.source.release')),
                    h('option', { value: 'source' }, t('update.options.source.source')),
                  ),
                ),
                h(FormField, { label: t('install.plan.subdirectory') },
                  h('input', {
                    type: 'text',
                    className: 'ghpm-input',
                    value: subdirectory,
                    placeholder: t('install.subdirectory.placeholder'),
                    disabled: busy,
                    autoComplete: 'off',
                    spellCheck: false,
                    onChange: event => setSubdirectory(event.target.value),
                  }),
                ),
              ),
              h('div', { className: 'ghpm-form-field' },
                h('label', { className: 'ghpm-form-label' }, t('update.options.url')),
                h('div', { className: 'ghpm-form-row' },
                  h('input', {
                    type: 'text',
                    className: 'ghpm-input',
                    value: url,
                    placeholder: t('update.options.url.placeholder'),
                    disabled: busy,
                    autoComplete: 'off',
                    spellCheck: false,
                    onChange: event => setUrl(event.target.value),
                  }),
                  h('button', {
                    type: 'button',
                    className: 'ghpm-button',
                    disabled: busy || versionOptions.optionsBusy || url.trim() === '',
                    onClick: versionOptions.identify,
                  }, versionOptions.optionsBusy ? t('install.identify.busy') : t('button.checkRepo')),
                ),
                h('span', { className: 'ghpm-form-hint' }, t('install.identify.hint')),
              ),
              versionOptions.optionsError
                ? h(ActionError, { t, error: versionOptions.optionsError })
                : null,
              versionOptions.picker,
            ),
        h('div', { className: 'ghpm-form-field' },
          h(CheckboxField, {
            label: t('update.options.ignoreCompatibility'),
            checked: ignoreCompatibility,
            onChange: setIgnoreCompatibility,
            disabled: busy,
          }),
          h('span', { className: 'ghpm-form-hint' }, t('update.options.ignoreCompatibility.hint')),
        ),
        enabledMirrors.length > 0
          ? h('p', { className: 'ghpm-note' },
              t('update.options.mirrors') + ': ' + enabledMirrors.map(mirror => mirror.name).join(' → ') + ' → GitHub')
          : null,
        error ? h(ActionError, { t, error, onDismiss: () => setError(null), onApproveBuilds: approveAndRetry, approveBusy }) : null,
        busy
          ? h(ActionProgress, { t, label: busyLabel, progressId })
          : (!error && lastProgress && lastProgress.status === 'failed'
              ? h('div', { className: 'ghpm-last-progress' },
                  h(ActionProgress, { t, label: lastProgress.title || '', progressId, progress: lastProgress }),
                )
              : null),
        h('div', { className: 'ghpm-form-actions' },
          h('button', {
            type: 'button',
            className: 'ghpm-button',
            onClick: closeModal,
            disabled: busy,
          }, t('button.cancel')),
          h('button', {
            type: 'button',
            className: 'ghpm-button ghpm-button-primary',
            onClick: start,
            disabled: busy,
          }, t('update.options.check')),
        ),
      );

      return h('div', { className: 'ghpm-inline-action' },
        h('button', {
          type: 'button',
          className: 'ghpm-button ghpm-button-small ghpm-button-primary',
          onClick: openModal,
          'aria-label': t('button.update') + ' ' + entry.name,
        }, t('button.update')),
        open
          ? h(ActionModal, { t, title: t('update.title') + ' · ' + entry.name, onClose: closeModal, busy, wide: true },
              success
                ? h(SuccessBox, {
                    t,
                    title: t(restartRequired ? 'update.successRestart' : 'update.success'),
                    body: t(restartRequired ? 'update.successRestartBody' : 'update.success.body'),
                    onClose: closeModal,
                  })
                : (plan
                    ? h(React.Fragment, null,
                        h(UpdatePlanView, {
                          t, plan, busy, progressId,
                          onConfirm: confirm,
                          onCancel: backToOptions,
                          approveBuilds: approvePlanBuilds,
                          onApproveBuildsChange: setApprovePlanBuilds,
                        }),
                        error ? h(ActionError, { t, error, onDismiss: () => setError(null), onApproveBuilds: approveAndRetry, approveBusy }) : null,
                      )
                    : h(React.Fragment, null,
                        h('p', { className: 'ghpm-note' }, t('update.intro')),
                        optionsBody,
                      )),
            )
          : null,
      );
    }


    function SelfUpdateAction({ t, onDone }) {
      const [open, setOpen] = useState(false);
      const [busy, setBusy] = useState(false);
      const [busyLabel, setBusyLabel] = useState('');
      const [plan, setPlan] = useState(null);
      const [token, setToken] = useState(null);
      const [error, setError] = useState(null);
      const [success, setSuccess] = useState(null);
      const [progressId, setProgressId] = useState(null);
      const [lastProgress, setLastProgress] = useState(null);

      const openModal = useCallback(() => {
        setPlan(null); setToken(null); setError(null); setSuccess(null); setLastProgress(null);
        setOpen(true);
      }, []);

      const closeModal = useCallback(() => {
        if (busy) return;
        setOpen(false); setPlan(null); setToken(null); setError(null); setSuccess(null); setLastProgress(null);
      }, [busy]);

      const prepare = useCallback(async () => {
        setError(null); setSuccess(null); setPlan(null); setToken(null); setLastProgress(null);
        setBusy(true); setBusyLabel(t('progress.updatePlan'));
        const nextProgressId = newProgressId();
        setProgressId(nextProgressId);
        try {
          const result = await callRpc('plan-self-update', { progressId: nextProgressId });
          const snapshot = await callRpc('progress', { id: nextProgressId }).catch(() => null);
          if (snapshot) setLastProgress(snapshot);
          setPlan(result.plan);
          setToken(result.confirmationToken);
        } catch (planError) {
          const snapshot = await callRpc('progress', { id: nextProgressId }).catch(() => null);
          if (snapshot) setLastProgress(snapshot);
          setError(planError);
        } finally {
          setBusy(false); setBusyLabel('');
        }
      }, [t]);

      const confirm = useCallback(async () => {
        if (!token) return;
        setError(null); setBusy(true); setBusyLabel(t('progress.updateConfirm'));
        const nextProgressId = newProgressId();
        setProgressId(nextProgressId);
        try {
          const result = await callRpc('confirm-self-update', { token, progressId: nextProgressId });
          const snapshot = await callRpc('progress', { id: nextProgressId }).catch(() => null);
          if (snapshot) setLastProgress(snapshot);
          setSuccess(result.update);
          setPlan(null); setToken(null);
        } catch (confirmError) {
          const snapshot = await callRpc('progress', { id: nextProgressId }).catch(() => null);
          if (snapshot) setLastProgress(snapshot);
          setPlan(null); setToken(null);
          setError(confirmError);
        } finally {
          setBusy(false); setBusyLabel('');
        }
      }, [token, t]);

      const restartRequired = Boolean(success && success.restartRequired === true);
      return h('div', { className: 'ghpm-inline-action' },
        h('button', {
          type: 'button',
          className: 'ghpm-button ghpm-button-small',
          onClick: openModal,
        }, t('selfupdate.button')),
        open
          ? h(ActionModal, { t, title: t('selfupdate.title'), onClose: closeModal, busy, wide: true },
              success
                ? h(SuccessBox, {
                    t,
                    title: t(restartRequired ? 'update.successRestart' : 'selfupdate.success'),
                    body: t(restartRequired ? 'update.successRestartBody' : 'selfupdate.success.body'),
                    onClose: closeModal,
                  })
                : (plan
                    ? h(React.Fragment, null,
                        h('div', { className: 'ghpm-inline-panel', role: 'region', 'aria-live': 'polite', 'aria-label': t('selfupdate.title') },
                          h('h4', { className: 'ghpm-section-title' }, t('selfupdate.title')),
                          h('dl', { className: 'ghpm-fields' },
                            h(Field, { label: t('update.plan.from') }, plan.fromVersion || '—'),
                            h(Field, { label: t('update.plan.to') }, plan.toVersion || '—'),
                            h(Field, { label: t('selfupdate.tag'), mono: true }, plan.tag || '—'),
                            h(Field, { label: t('update.plan.spec'), mono: true }, plan.installSpec || '—'),
                            plan.mirror ? h(Field, { label: t('install.plan.mirror') }, plan.mirror.name || plan.mirror.id || '—') : null,
                          ),
                          h(PlanTextList, { t, title: t('update.plan.warnings'), items: asArray(plan.warnings).map(String) }),
                          busy ? h(ActionProgress, { t, label: busyLabel, progressId }) : null,
                          h(PlanActions, { t, busy, confirmLabel: t('button.confirmUpdate'), onConfirm: confirm, onCancel: () => { setPlan(null); setToken(null); } }),
                        ),
                      )
                    : h(React.Fragment, null,
                        h('p', { className: 'ghpm-note' }, t('selfupdate.intro')),
                        error ? h(ActionError, { t, error, onDismiss: () => setError(null) }) : null,
                        busy
                          ? h(ActionProgress, { t, label: busyLabel, progressId })
                          : (!error && lastProgress && lastProgress.status === 'failed'
                              ? h('div', { className: 'ghpm-last-progress' },
                                  h(ActionProgress, { t, label: lastProgress.title || '', progressId, progress: lastProgress }),
                                )
                              : null),
                        h('div', { className: 'ghpm-form-actions' },
                          h('button', { type: 'button', className: 'ghpm-button', onClick: closeModal, disabled: busy }, t('button.cancel')),
                          h('button', { type: 'button', className: 'ghpm-button ghpm-button-primary', onClick: prepare, disabled: busy }, t('selfupdate.check')),
                        ),
                      )),
            )
          : null,
      );
    }
    function EntryRow({ t, entry, source, latest, openPackage, onChanged, mirrors }) {
      const sourceKind = source ? source.sourceKind : entry.sourceRecordKind;
      const repository = source
        ? source.owner + '/' + source.repo
        : entry.githubSourceUrl;
      return h('li', { className: 'ghpm-card' },
        h('div', { className: 'ghpm-card-head' },
          h('div', { className: 'ghpm-card-title' },
            h('span', { className: 'ghpm-name', title: entry.name }, entry.name),
            h('span', { className: 'ghpm-version' }, entry.version || '—'),
          ),
          h('div', { className: 'ghpm-badges' },
            h(Badge, { tone: entry.enabled ? 'success' : 'neutral' }, entry.enabled ? t('row.enabled') : t('row.disabled')),
            sourceKind
              ? h(Badge, { tone: 'info' }, t('row.source') + ': ' + enumText(t, 'sourceKind', sourceKind))
              : h(Badge, { tone: 'neutral' }, t('row.noRecord')),
            source && source.managed === false ? h(Badge, { tone: 'warn' }, t('row.unmanaged')) : null,
            entry.needsBackfill ? h(Badge, { tone: 'warn' }, t('row.needsBackfill')) : null,
            entry.hasGithubSource
              ? h(Badge, { tone: 'success' }, t('row.nativeGithub'))
              : h(Badge, { tone: 'warn' }, t('row.noNativeGithub')),
            entry.nativeUpdateKind
              ? h(Badge, { tone: 'neutral' }, t('row.updateKind') + ': ' + enumText(t, 'updateKind', entry.nativeUpdateKind))
              : null,
          ),
        ),
        h('div', { className: 'ghpm-meta' },
          repository
            ? h('div', null,
                t('row.repository') + ': ',
                h('code', { className: 'ghpm-mono', title: source ? source.canonicalRepoUrl : entry.githubSourceUrl }, repository),
              )
            : null,
          source
            ? h('div', null, t('row.selector') + ': ', h('code', { className: 'ghpm-mono' }, selectorText(t, source.selector)))
            : null,
          latest
            ? h('div', null,
                t('row.latestOp') + ': ',
                h(Badge, { tone: statusTone(latest.status) }, enumText(t, 'opStatus', latest.status)),
              )
            : null,
          entry.readOnlyReason
            ? h('div', { className: 'ghpm-warning' }, t('row.readOnlyReason') + ': ' + entry.readOnlyReason)
            : null,
          entry.removable === false
            ? h('div', { className: 'ghpm-warning' }, t('row.notRemovable'))
            : null,
          entry.errorCode
            ? h('div', { className: 'ghpm-error-text' }, t('row.errorCode') + ': ' + entry.errorCode)
            : null,
        ),
        h('div', { className: 'ghpm-row-actions' },
          h(BackfillAction, { t, entry, source, onDone: onChanged }),
          h(UpdateAction, { t, entry, source, onDone: onChanged, mirrors }),
          openPackage
            ? h('div', { className: 'ghpm-inline-action' },
                h('button', {
                  type: 'button',
                  className: 'ghpm-button ghpm-button-small',
                  onClick: () => openPackage(entry.name),
                  'aria-label': t('button.open') + ' ' + entry.name,
                }, t('button.open')),
              )
            : null,
        ),
      );
    }

    function MirrorPanel({ t, mirrors, onChanged }) {
      const [name, setName] = useState('');
      const [prefix, setPrefix] = useState('');
      const [gitTemplate, setGitTemplate] = useState('');
      const [downloadTemplate, setDownloadTemplate] = useState('');
      const [apiTemplate, setApiTemplate] = useState('');
      const [editingId, setEditingId] = useState(null);
      const [busy, setBusy] = useState(false);
      const [error, setError] = useState(null);
      const [success, setSuccess] = useState('');
      const [reorderBusy, setReorderBusy] = useState(false);
      const list = asArray(mirrors);

      const resetForm = useCallback(() => {
        setEditingId(null);
        setName('');
        setPrefix('');
        setGitTemplate('');
        setDownloadTemplate('');
        setApiTemplate('');
      }, []);

      const startEdit = useCallback(mirror => {
        setEditingId(mirror.id);
        setName(mirror.name || '');
        setPrefix(mirror.prefix || '');
        setGitTemplate(mirror.gitTemplate || '');
        setDownloadTemplate(mirror.downloadTemplate || '');
        setApiTemplate(mirror.apiTemplate || '');
        setError(null);
        setSuccess('');
      }, []);

      const submit = useCallback(async event => {
        if (event && typeof event.preventDefault === 'function') event.preventDefault();
        setError(null);
        setSuccess('');
        if (prefix.trim() === '' && gitTemplate.trim() === '' && downloadTemplate.trim() === '' && apiTemplate.trim() === '') {
          setError(new RpcError('INVALID_MIRROR', t('mirrors.prefix.required')));
          return;
        }
        setBusy(true);
        try {
          const payload = {
            name: name.trim(),
            prefix: prefix.trim(),
            gitTemplate: gitTemplate.trim(),
            downloadTemplate: downloadTemplate.trim(),
            apiTemplate: apiTemplate.trim(),
          };
          if (editingId !== null) {
            const existing = list.find(mirror => mirror.id === editingId);
            payload.id = editingId;
            payload.enabled = existing ? existing.enabled === true : true;
            await callRpc('save-mirror', payload);
            setSuccess(t('mirrors.editSaved'));
          } else {
            payload.enabled = true;
            await callRpc('save-mirror', payload);
            setSuccess(t('mirrors.saved'));
          }
          resetForm();
          if (typeof onChanged === 'function') onChanged();
        } catch (saveError) {
          setError(saveError);
        } finally {
          setBusy(false);
        }
      }, [editingId, name, prefix, gitTemplate, downloadTemplate, apiTemplate, list, t, onChanged, resetForm]);

      const toggle = useCallback(async mirror => {
        setBusy(true);
        setError(null);
        setSuccess('');
        try {
          await callRpc('save-mirror', { id: mirror.id, name: mirror.name, enabled: mirror.enabled !== true });
          if (typeof onChanged === 'function') onChanged();
        } catch (toggleError) {
          setError(toggleError);
        } finally {
          setBusy(false);
        }
      }, [onChanged]);

      const remove = useCallback(async mirror => {
        setBusy(true);
        setError(null);
        setSuccess('');
        try {
          await callRpc('delete-mirror', { id: mirror.id });
          if (typeof onChanged === 'function') onChanged();
        } catch (removeError) {
          setError(removeError);
        } finally {
          setBusy(false);
        }
      }, [onChanged]);

      const move = useCallback(async (index, delta) => {
        const target = index + delta;
        if (target < 0 || target >= list.length) return;
        const ids = list.map(mirror => mirror.id);
        const [moved] = ids.splice(index, 1);
        ids.splice(target, 0, moved);
        setReorderBusy(true);
        setError(null);
        setSuccess('');
        try {
          await callRpc('reorder-mirrors', { ids });
          setSuccess(t('mirrors.reordered'));
          if (typeof onChanged === 'function') onChanged();
        } catch (moveError) {
          setError(moveError);
        } finally {
          setReorderBusy(false);
        }
      }, [list, t, onChanged]);

      const mirrorFacts = mirror => {
        const parts = [];
        if (mirror.prefix) parts.push('prefix: ' + mirror.prefix);
        if (mirror.gitTemplate) parts.push('git: ' + mirror.gitTemplate);
        if (mirror.downloadTemplate) parts.push('download: ' + mirror.downloadTemplate);
        if (mirror.apiTemplate) parts.push('api: ' + mirror.apiTemplate);
        return parts;
      };

      return h('div', { className: 'ghpm-action-panel ghpm-mirrors', role: 'region', 'aria-label': t('mirrors.title') },
        h('div', { className: 'ghpm-panel-head' },
          h('div', null,
            h('h4', { className: 'ghpm-section-title' }, t('mirrors.title')),
            h('p', { className: 'ghpm-note' }, t('mirrors.intro')),
            h('p', { className: 'ghpm-note' }, t('mirrors.repoProbe')),
            h('p', { className: 'ghpm-note' }, t('mirrors.orderHint')),
          ),
        ),
        error ? h(ActionError, { t, error, onDismiss: () => setError(null) }) : null,
        success ? h('p', { className: 'ghpm-note', role: 'status' }, success) : null,
        list.length === 0
          ? h('p', { className: 'ghpm-note' }, t('mirrors.empty'))
          : h('ul', { className: 'ghpm-mirror-list' },
              list.map((mirror, index) => h('li', { key: mirror.id, className: 'ghpm-mirror-item' },
                h('div', { className: 'ghpm-mirror-head' },
                  h('div', { className: 'ghpm-mirror-title' },
                    h('span', { className: 'ghpm-mirror-priority', title: t('mirrors.priority') }, '#' + String(index + 1)),
                    h('span', { className: 'ghpm-name' }, mirror.name),
                    h(Badge, { tone: mirror.enabled ? 'success' : 'neutral' }, mirror.enabled ? t('mirrors.enabled') : t('mirrors.disabled')),
                  ),
                  h('div', { className: 'ghpm-mirror-order' },
                    h('button', {
                      type: 'button',
                      className: 'ghpm-button ghpm-button-small ghpm-icon-button',
                      disabled: busy || reorderBusy || index === 0,
                      onClick: () => move(index, -1),
                      'aria-label': t('mirrors.moveUp'),
                      title: t('mirrors.moveUp'),
                    }, '↑'),
                    h('button', {
                      type: 'button',
                      className: 'ghpm-button ghpm-button-small ghpm-icon-button',
                      disabled: busy || reorderBusy || index === list.length - 1,
                      onClick: () => move(index, 1),
                      'aria-label': t('mirrors.moveDown'),
                      title: t('mirrors.moveDown'),
                    }, '↓'),
                  ),
                ),
                h('code', { className: 'ghpm-mono ghpm-mirror-url' }, mirror.prefix || mirror.gitTemplate || mirror.downloadTemplate || mirror.apiTemplate || '—'),
                mirrorFacts(mirror).length > 0
                  ? h('div', { className: 'ghpm-mirror-templates' },
                      mirrorFacts(mirror).map((part, index) => h('code', { key: index, className: 'ghpm-mono' }, part)),
                    )
                  : null,
                h('div', { className: 'ghpm-mirror-actions' },
                  h('button', {
                    type: 'button',
                    className: 'ghpm-button ghpm-button-small',
                    disabled: busy,
                    onClick: () => startEdit(mirror),
                  }, t('mirrors.edit')),
                  h('button', {
                    type: 'button',
                    className: 'ghpm-button ghpm-button-small',
                    disabled: busy,
                    onClick: () => toggle(mirror),
                  }, mirror.enabled ? t('mirrors.disable') : t('mirrors.enable')),
                  h('button', {
                    type: 'button',
                    className: 'ghpm-button ghpm-button-small',
                    disabled: busy,
                    onClick: () => remove(mirror),
                  }, t('mirrors.delete')),
                ),
              )),
            ),
        h('form', { className: 'ghpm-form', onSubmit: submit },
          h('h5', { className: 'ghpm-plan-subtitle' }, editingId !== null ? t('mirrors.editing') : t('mirrors.add')),
          editingId !== null ? h('p', { className: 'ghpm-note' }, t('mirrors.editHint')) : null,
          h('div', { className: 'ghpm-form-grid' },
            h(FormField, { label: t('mirrors.name') },
              h('input', {
                type: 'text',
                className: 'ghpm-input',
                value: name,
                placeholder: t('mirrors.namePlaceholder'),
                disabled: busy,
                autoComplete: 'off',
                spellCheck: false,
                onChange: event => setName(event.target.value),
              }),
            ),
            h(FormField, { label: t('mirrors.prefix'), hint: t('mirrors.prefix.hint') },
              h('input', {
                type: 'text',
                className: 'ghpm-input',
                value: prefix,
                placeholder: t('mirrors.prefix.placeholder'),
                disabled: busy,
                autoComplete: 'off',
                spellCheck: false,
                onChange: event => setPrefix(event.target.value),
              }),
            ),
          ),
          h('details', { className: 'ghpm-mirror-advanced' },
            h('summary', null, t('mirrors.advanced')),
            h('div', { className: 'ghpm-form-grid' },
              h(FormField, { label: t('mirrors.gitTemplate') },
                h('input', {
                  type: 'text',
                  className: 'ghpm-input',
                  value: gitTemplate,
                  placeholder: t('mirrors.template.placeholder'),
                  disabled: busy,
                  autoComplete: 'off',
                  spellCheck: false,
                  onChange: event => setGitTemplate(event.target.value),
                }),
              ),
              h(FormField, { label: t('mirrors.downloadTemplate') },
                h('input', {
                  type: 'text',
                  className: 'ghpm-input',
                  value: downloadTemplate,
                  placeholder: t('mirrors.template.placeholder'),
                  disabled: busy,
                  autoComplete: 'off',
                  spellCheck: false,
                  onChange: event => setDownloadTemplate(event.target.value),
                }),
              ),
              h(FormField, { label: t('mirrors.apiTemplate'), wide: true, hint: t('mirrors.template.hint') },
                h('input', {
                  type: 'text',
                  className: 'ghpm-input',
                  value: apiTemplate,
                  placeholder: t('mirrors.template.placeholder'),
                  disabled: busy,
                  autoComplete: 'off',
                  spellCheck: false,
                  onChange: event => setApiTemplate(event.target.value),
                }),
              ),
            ),
          ),
          h('div', { className: 'ghpm-form-actions' },
            editingId !== null
              ? h('button', {
                  type: 'button',
                  className: 'ghpm-button',
                  disabled: busy,
                  onClick: resetForm,
                }, t('mirrors.cancelEdit'))
              : null,
            h('button', {
              type: 'submit',
              className: 'ghpm-button ghpm-button-primary',
              disabled: busy,
            }, editingId !== null ? t('mirrors.saveEdit') : t('mirrors.add')),
          ),
        ),
      );
    }

    function NpmRegistryPanel({ t, registries, onChanged }) {
      const [name, setName] = useState('');
      const [url, setUrl] = useState('');
      const [editingId, setEditingId] = useState(null);
      const [busy, setBusy] = useState(false);
      const [error, setError] = useState(null);
      const [success, setSuccess] = useState('');
      const [reorderBusy, setReorderBusy] = useState(false);
      const list = asArray(registries);

      const resetForm = useCallback(() => {
        setEditingId(null);
        setName('');
        setUrl('');
      }, []);

      const startEdit = useCallback(registry => {
        setEditingId(registry.id);
        setName(registry.name || '');
        setUrl(registry.url || '');
        setError(null);
        setSuccess('');
      }, []);

      const submit = useCallback(async event => {
        if (event && typeof event.preventDefault === 'function') event.preventDefault();
        setError(null);
        setSuccess('');
        if (url.trim() === '') {
          setError(new RpcError('INVALID_MIRROR', t('npm.url.required')));
          return;
        }
        setBusy(true);
        try {
          const payload = { name: name.trim(), url: url.trim() };
          if (editingId !== null) {
            const existing = list.find(registry => registry.id === editingId);
            payload.id = editingId;
            payload.enabled = existing ? existing.enabled === true : true;
            await callRpc('save-npm-registry', payload);
            setSuccess(t('npm.editSaved'));
          } else {
            payload.enabled = true;
            await callRpc('save-npm-registry', payload);
            setSuccess(t('npm.saved'));
          }
          resetForm();
          if (typeof onChanged === 'function') onChanged();
        } catch (saveError) {
          setError(saveError);
        } finally {
          setBusy(false);
        }
      }, [editingId, name, url, list, t, onChanged, resetForm]);

      const toggle = useCallback(async registry => {
        setBusy(true);
        setError(null);
        setSuccess('');
        try {
          await callRpc('save-npm-registry', { id: registry.id, name: registry.name, url: registry.url, enabled: registry.enabled !== true });
          if (typeof onChanged === 'function') onChanged();
        } catch (toggleError) {
          setError(toggleError);
        } finally {
          setBusy(false);
        }
      }, [onChanged]);

      const remove = useCallback(async registry => {
        setBusy(true);
        setError(null);
        setSuccess('');
        try {
          await callRpc('delete-npm-registry', { id: registry.id });
          if (typeof onChanged === 'function') onChanged();
        } catch (removeError) {
          setError(removeError);
        } finally {
          setBusy(false);
        }
      }, [onChanged]);

      const move = useCallback(async (index, delta) => {
        const target = index + delta;
        if (target < 0 || target >= list.length) return;
        const ids = list.map(registry => registry.id);
        const [moved] = ids.splice(index, 1);
        ids.splice(target, 0, moved);
        setReorderBusy(true);
        setError(null);
        setSuccess('');
        try {
          await callRpc('reorder-npm-registries', { ids });
          setSuccess(t('npm.reordered'));
          if (typeof onChanged === 'function') onChanged();
        } catch (moveError) {
          setError(moveError);
        } finally {
          setReorderBusy(false);
        }
      }, [list, t, onChanged]);

      return h('div', { className: 'ghpm-action-panel ghpm-mirrors', role: 'region', 'aria-label': t('npm.title') },
        h('div', { className: 'ghpm-panel-head' },
          h('div', null,
            h('h4', { className: 'ghpm-section-title' }, t('npm.title')),
            h('p', { className: 'ghpm-note' }, t('npm.intro')),
            h('p', { className: 'ghpm-note' }, t('npm.orderHint')),
          ),
        ),
        error ? h(ActionError, { t, error, onDismiss: () => setError(null) }) : null,
        success ? h('p', { className: 'ghpm-note', role: 'status' }, success) : null,
        list.length === 0
          ? h('p', { className: 'ghpm-note' }, t('npm.empty'))
          : h('ul', { className: 'ghpm-mirror-list' },
              list.map((registry, index) => h('li', { key: registry.id, className: 'ghpm-mirror-item' },
                h('div', { className: 'ghpm-mirror-head' },
                  h('div', { className: 'ghpm-mirror-title' },
                    h('span', { className: 'ghpm-mirror-priority', title: t('mirrors.priority') }, '#' + String(index + 1)),
                    h('span', { className: 'ghpm-name' }, registry.name),
                    h(Badge, { tone: registry.enabled ? 'success' : 'neutral' }, registry.enabled ? t('mirrors.enabled') : t('mirrors.disabled')),
                  ),
                  h('div', { className: 'ghpm-mirror-order' },
                    h('button', {
                      type: 'button',
                      className: 'ghpm-button ghpm-button-small ghpm-icon-button',
                      disabled: busy || reorderBusy || index === 0,
                      onClick: () => move(index, -1),
                      'aria-label': t('mirrors.moveUp'),
                      title: t('mirrors.moveUp'),
                    }, '↑'),
                    h('button', {
                      type: 'button',
                      className: 'ghpm-button ghpm-button-small ghpm-icon-button',
                      disabled: busy || reorderBusy || index === list.length - 1,
                      onClick: () => move(index, 1),
                      'aria-label': t('mirrors.moveDown'),
                      title: t('mirrors.moveDown'),
                    }, '↓'),
                  ),
                ),
                h('code', { className: 'ghpm-mono ghpm-mirror-url' }, registry.url || '—'),
                h('div', { className: 'ghpm-mirror-actions' },
                  h('button', {
                    type: 'button',
                    className: 'ghpm-button ghpm-button-small',
                    disabled: busy,
                    onClick: () => startEdit(registry),
                  }, t('mirrors.edit')),
                  h('button', {
                    type: 'button',
                    className: 'ghpm-button ghpm-button-small',
                    disabled: busy,
                    onClick: () => toggle(registry),
                  }, registry.enabled ? t('mirrors.disable') : t('mirrors.enable')),
                  h('button', {
                    type: 'button',
                    className: 'ghpm-button ghpm-button-small',
                    disabled: busy,
                    onClick: () => remove(registry),
                  }, t('mirrors.delete')),
                ),
              )),
            ),
        h('form', { className: 'ghpm-form', onSubmit: submit },
          h('h5', { className: 'ghpm-plan-subtitle' }, editingId !== null ? t('mirrors.editing') : t('npm.add')),
          editingId !== null ? h('p', { className: 'ghpm-note' }, t('npm.editHint')) : null,
          h('div', { className: 'ghpm-form-grid' },
            h(FormField, { label: t('npm.name') },
              h('input', {
                type: 'text',
                className: 'ghpm-input',
                value: name,
                placeholder: t('npm.namePlaceholder'),
                disabled: busy,
                autoComplete: 'off',
                spellCheck: false,
                onChange: event => setName(event.target.value),
              }),
            ),
            h(FormField, { label: t('npm.url'), hint: t('npm.url.hint') },
              h('input', {
                type: 'text',
                className: 'ghpm-input',
                value: url,
                placeholder: t('npm.url.placeholder'),
                disabled: busy,
                autoComplete: 'off',
                spellCheck: false,
                onChange: event => setUrl(event.target.value),
              }),
            ),
          ),
          h('div', { className: 'ghpm-form-actions' },
            editingId !== null
              ? h('button', {
                  type: 'button',
                  className: 'ghpm-button',
                  disabled: busy,
                  onClick: resetForm,
                }, t('mirrors.cancelEdit'))
              : null,
            h('button', {
              type: 'submit',
              className: 'ghpm-button ghpm-button-primary',
              disabled: busy,
            }, editingId !== null ? t('mirrors.saveEdit') : t('npm.add')),
          ),
        ),
      );
    }

    function GitHubManagerTab({ t, openPackage }) {
      const { data, loading, refreshing, error, reload } = useManagerData();
      const index = useMemo(() => makeIndex(data), [data]);
      const entries = index.entries.filter(entry => entry && entry.thirdParty === true);
      const summary = data && data.scan && data.scan.summary ? data.scan.summary : {};
      const canOpen = typeof openPackage === 'function';
      const [installOpen, setInstallOpen] = useState(false);
      const [installBusy, setInstallBusy] = useState(false);
      const [activeTab, setActiveTab] = useState('plugins');

      let pluginsContent;
      if (data === null) {
        if (loading) {
          pluginsContent = h(LoadingState, { t });
        } else if (error) {
          pluginsContent = h(ErrorState, { t, error, onRetry: reload });
        } else {
          pluginsContent = h(EmptyState, {
            t,
            title: t('tab.empty.title'),
            body: t('tab.empty.body'),
          });
        }
      } else {
        pluginsContent = h(React.Fragment, null,
          error ? h(InlineError, { t, error, onRetry: reload }) : null,
          h(SummaryStrip, { t, summary }),
          entries.length === 0
            ? h(EmptyState, { t, title: t('tab.empty.title'), body: t('tab.empty.body') })
            : h('ul', { className: 'ghpm-card-list', 'aria-label': t('tab.listLabel') },
                entries.map(entry => h(EntryRow, {
                  key: entry.name,
                  t,
                  entry,
                  source: index.sourceByBundle.get(entry.name) || null,
                  latest: index.latestByBundle.get(entry.name) || null,
                  openPackage: canOpen ? openPackage : null,
                  onChanged: reload,
                  mirrors: index.mirrors,
                })),
              ),
        );
      }

      const tabItems = [
        { id: 'plugins', label: t('tab.plugins') + (entries.length > 0 ? ' (' + entries.length + ')' : '') },
        { id: 'mirrors', label: t('tab.mirrors') + (index.mirrors.length > 0 ? ' (' + index.mirrors.length + ')' : '') },
        { id: 'npm', label: t('tab.npm') + (index.npmRegistries.length > 0 ? ' (' + index.npmRegistries.length + ')' : '') },
        { id: 'logs', label: t('tab.logs') },
      ];
      const tabs = h('div', { className: 'ghpm-tabs', role: 'tablist', 'aria-label': t('tabs.label') },
        tabItems.map(item => h('button', {
          key: item.id,
          type: 'button',
          role: 'tab',
          className: 'ghpm-tab' + (activeTab === item.id ? ' ghpm-tab-active' : ''),
          'aria-selected': activeTab === item.id ? 'true' : 'false',
          onClick: () => setActiveTab(item.id),
        }, item.label)),
      );

      let tabContent;
      if (activeTab === 'mirrors') {
        tabContent = h(MirrorPanel, { t, mirrors: index.mirrors, onChanged: reload });
      } else if (activeTab === 'npm') {
        tabContent = h(NpmRegistryPanel, { t, registries: index.npmRegistries, onChanged: reload });
      } else if (activeTab === 'logs') {
        tabContent = h(LogViewer, { t });
      } else {
        tabContent = pluginsContent;
      }

      return h(React.Fragment, null,
        h('style', null, styleText),
        h('section', { className: 'ghpm-root', 'aria-busy': loading || refreshing },
          h('div', { className: 'ghpm-header' },
            h('div', { className: 'ghpm-header-copy' },
              h('h2', { className: 'ghpm-title' }, t('tab.title')),
              h('p', { className: 'ghpm-subtitle' }, t('tab.intro')),
            ),
            h('div', { className: 'ghpm-toolbar' },
              h(SelfUpdateAction, { t, onDone: reload }),
              h('button', {
                type: 'button',
                className: 'ghpm-button ghpm-button-primary',
                onClick: () => setInstallOpen(value => !value),
                'aria-expanded': installOpen ? 'true' : 'false',
                disabled: installBusy,
              }, installOpen ? t('button.close') : t('button.install')),
              h('button', {
                type: 'button',
                className: 'ghpm-button',
                onClick: reload,
                disabled: loading || refreshing,
              }, loading ? t('common.loading') : refreshing ? t('common.refreshing') : t('button.refresh')),
            ),
          ),
          installOpen
            ? h(InstallPanel, {
                t,
                onClose: () => setInstallOpen(false),
                onDone: reload,
                onBusyChange: setInstallBusy,
              })
            : null,
          tabs,
          tabContent,
        ),
      );
    }

    function SourceBody({ t, entry, source, operations, onChanged, mirrors }) {
      if (!entry) {
        return h(EmptyState, {
          t,
          title: t('source.entryMissing.title'),
          body: t('source.entryMissing.body'),
        });
      }

      const verification = source && source.verification ? source.verification : {};
      const recent = operations.slice(0, 4);
      const nativeFields = [
        h(Field, { key: 'version', label: t('source.native.version') }, entry.version || '—'),
        h(Field, { key: 'enabled', label: t('source.native.enabled') }, yesNo(t, entry.enabled)),
        h(Field, { key: 'source', label: t('source.native.source'), mono: true }, entry.source || '—'),
        h(Field, { key: 'github', label: t('source.native.github'), mono: true }, entry.githubSourceUrl || '—'),
        h(Field, { key: 'updateKind', label: t('source.native.updateKind') }, enumText(t, 'updateKind', entry.nativeUpdateKind)),
        h(Field, { key: 'updateEligible', label: t('source.native.updateEligible') }, yesNo(t, entry.nativeUpdateEligible)),
        h(Field, { key: 'needsBackfill', label: t('source.native.needsBackfill') }, yesNo(t, entry.needsBackfill)),
        h(Field, { key: 'readOnlyReason', label: t('source.native.readOnlyReason') }, entry.readOnlyReason || '—'),
        h(Field, { key: 'error', label: t('source.native.error') }, entry.errorCode || '—'),
      ];
      const recordFields = source
        ? [
            h(Field, { key: 'kind', label: t('source.record.kind') }, enumText(t, 'sourceKind', source.sourceKind)),
            h(Field, { key: 'managed', label: t('source.record.managed') }, yesNo(t, source.managed)),
            h(Field, { key: 'repo', label: t('source.record.repo'), mono: true }, source.canonicalRepoUrl),
            h(Field, { key: 'subdirectory', label: t('source.record.subdirectory') }, source.subdirectory || t('source.record.root')),
            h(Field, { key: 'selector', label: t('source.record.selector'), mono: true }, selectorText(t, source.selector)),
            h(Field, { key: 'commit', label: t('source.record.commit'), mono: true }, source.commit),
            h(Field, { key: 'tag', label: t('source.record.tag'), mono: true }, source.tag || '—'),
            h(Field, { key: 'manifestVersion', label: t('source.record.manifestVersion') }, source.manifestVersion),
            h(Field, { key: 'installSpec', label: t('source.record.installSpec'), mono: true }, source.installSpec || '—'),
            h(Field, { key: 'installedAt', label: t('source.record.installedAt') }, formatTime(source.installedAt)),
            h(Field, { key: 'updatedAt', label: t('source.record.updatedAt') }, formatTime(source.updatedAt)),
            h(Field, { key: 'verificationManifest', label: t('source.record.verification.manifest'), mono: true },
              (verification.manifestName || '—') + '@' + (verification.manifestVersion || '—'),
            ),
            h(Field, { key: 'verificationMatches', label: t('source.record.verification.matches') }, yesNo(t, verification.versionMatches)),
            h(Field, { key: 'verificationMethod', label: t('source.record.verification.method') },
              enumText(t, 'verificationMethod', verification.matchedBy),
            ),
            h(Field, { key: 'verificationRef', label: t('source.record.verification.ref'), mono: true },
              refText(t, verification.refKind, verification.ref),
            ),
          ]
        : null;

      return h(React.Fragment, null,
        h('div', { className: 'ghpm-panels' },
          h('div', { className: 'ghpm-panel' },
            h('h4', { className: 'ghpm-section-title' }, t('source.native.title')),
            h('dl', { className: 'ghpm-fields' }, nativeFields),
          ),
          h('div', { className: 'ghpm-panel' },
            h('h4', { className: 'ghpm-section-title' }, t('source.record.title')),
            source
              ? h('dl', { className: 'ghpm-fields' }, recordFields)
              : h(React.Fragment, null,
                  h('p', { className: 'ghpm-note' }, t('source.record.none')),
                  h('p', { className: 'ghpm-note' }, t(entry.hasGithubSource ? 'source.record.nativeHelp' : 'source.record.noneHelp')),
                ),
          ),
          h('div', { className: 'ghpm-panel' },
            h('h4', { className: 'ghpm-section-title' }, t('source.operations.title')),
            recent.length === 0
              ? h('p', { className: 'ghpm-note' }, t('source.operations.empty'))
              : h('ul', { className: 'ghpm-ops' },
                  recent.map((operation, position) => h(OperationItem, {
                    key: operation.id || String(position),
                    t,
                    operation,
                  })),
                ),
          ),
          h('div', { className: 'ghpm-panel' },
            h('h4', { className: 'ghpm-section-title' }, t('source.actions.title')),
            h('div', { className: 'ghpm-action-stack' },
              h(BackfillAction, { t, entry, source, onDone: onChanged }),
              h(UpdateAction, { t, entry, source, onDone: onChanged, mirrors }),
            ),
          ),
        ),
        h('p', { className: 'ghpm-note' }, t('source.note')),
      );
    }

    function SourceDetails({ t, packageName }) {
      const { data, loading, refreshing, error, reload } = useManagerData();
      const [logsOpen, setLogsOpen] = useState(false);
      const index = useMemo(() => makeIndex(data), [data]);
      const entry = index.entries.find(item => item && item.name === packageName) || null;
      const source = index.sourceByBundle.get(packageName) || null;
      const operations = index.operations.filter(operation =>
        operation && operation.target && operation.target.bundleName === packageName,
      );

      let content;
      if (data === null) {
        if (loading) {
          content = h(LoadingState, { t });
        } else if (error) {
          content = h(ErrorState, { t, error, onRetry: reload });
        } else {
          content = h(EmptyState, {
            t,
            title: t('source.entryMissing.title'),
            body: t('source.entryMissing.body'),
          });
        }
      } else {
        content = h(React.Fragment, null,
          error ? h(InlineError, { t, error, onRetry: reload }) : null,
          h(SourceBody, { t, entry, source, operations, onChanged: reload, mirrors: index.mirrors }),
        );
      }

      return h(React.Fragment, null,
        h('style', null, styleText),
        h('section', { className: 'ghpm-root ghpm-source', 'aria-busy': loading || refreshing },
          h('div', { className: 'ghpm-header' },
            h('div', { className: 'ghpm-header-copy' },
              h('h3', { className: 'ghpm-title' }, t('source.title')),
              h('p', { className: 'ghpm-subtitle' }, t('source.intro')),
            ),
            h('div', { className: 'ghpm-toolbar' },
              h('button', {
                type: 'button',
                className: 'ghpm-button',
                onClick: () => setLogsOpen(value => !value),
                'aria-expanded': logsOpen ? 'true' : 'false',
              }, logsOpen ? t('button.close') : t('button.logs')),
              h('button', {
                type: 'button',
                className: 'ghpm-button',
                onClick: reload,
                disabled: loading || refreshing,
              }, loading ? t('common.loading') : refreshing ? t('common.refreshing') : t('button.refresh')),
            ),
          ),
          logsOpen
            ? h(LogViewer, { t, onClose: () => setLogsOpen(false) })
            : null,
          content,
        ),
      );
    }

    function GitHubSourceSection({ t, subject }) {
      if (!subject || subject.kind !== 'bundle' || !subject.pkg) return null;
      const pkg = subject.pkg;
      if (pkg.official || pkg.name === SELF_NAME) return null;
      if (typeof pkg.name !== 'string' || pkg.name.length === 0) return null;
      return h(SourceDetails, { key: pkg.name, packageName: pkg.name, t });
    }

    const styleText = `
.ghpm-root, .ghpm-root * { box-sizing: border-box; }
.ghpm-root { display: flex; flex-direction: column; gap: 16px; width: 100%; min-width: 0; color: var(--dsw-alias-label-primary); font-size: var(--dsh-content-font-size, 14px); line-height: 1.5; }
.ghpm-source { margin-top: 16px; }
.ghpm-header { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.ghpm-header-copy { flex: 1 1 260px; min-width: 0; }
.ghpm-title { margin: 0; font-size: 1.15em; font-weight: 600; color: inherit; }
.ghpm-subtitle { margin: 4px 0 0; color: var(--dsw-alias-label-secondary); line-height: 1.55; max-width: 72ch; }
.ghpm-toolbar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.ghpm-tabs { display: flex; align-items: center; gap: 4px; border-bottom: 1px solid var(--dsw-alias-border-l1); flex-wrap: wrap; }
.ghpm-tab { appearance: none; font: inherit; color: var(--dsw-alias-label-secondary); background: none; border: none; border-bottom: 2px solid transparent; padding: 8px 12px; margin-bottom: -1px; cursor: pointer; }
.ghpm-tab:hover { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-interactive-bg-hover); border-radius: 8px 8px 0 0; }
.ghpm-tab-active { color: var(--dsw-alias-brand-primary); border-bottom-color: var(--dsw-alias-brand-primary); font-weight: 600; }
.ghpm-modal-backdrop { position: fixed; inset: 0; z-index: 1000; display: flex; align-items: center; justify-content: center; padding: 24px; background: rgba(0, 0, 0, 0.5); }
.ghpm-modal { width: min(1080px, 100%); max-height: 88vh; overflow: auto; background: var(--dsw-alias-bg-layer-1); border: 1px solid var(--dsw-alias-border-l1); border-radius: 12px; padding: 14px; box-shadow: 0 16px 48px rgba(0, 0, 0, 0.35); }
.ghpm-modal-wide { width: min(920px, 100%); }
.ghpm-modal-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin-bottom: 10px; }
.ghpm-last-progress { width: 100%; min-width: 0; }
.ghpm-logs { width: 100%; min-width: 0; }
.ghpm-logs-body { display: grid; grid-template-columns: minmax(220px, 300px) minmax(0, 1fr); gap: 12px; min-width: 0; }
.ghpm-logs-list { display: flex; flex-direction: column; gap: 6px; max-height: 420px; overflow: auto; min-width: 0; }
.ghpm-log-item { appearance: none; font: inherit; color: inherit; text-align: left; background: var(--dsw-alias-bg-layer-1); border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; padding: 8px 10px; cursor: pointer; display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.ghpm-log-item:hover { background: var(--dsw-alias-interactive-bg-hover); }
.ghpm-log-item-active { border-color: var(--dsw-alias-brand-primary); }
.ghpm-log-item-name { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; min-width: 0; overflow-wrap: anywhere; }
.ghpm-log-item-meta { color: var(--dsw-alias-label-secondary); font-size: 0.82em; }
.ghpm-logs-view { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.ghpm-logs-view-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.ghpm-logs-view-title { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.ghpm-logs-content { max-height: 420px; min-height: 120px; }
.ghpm-mirror-title { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; min-width: 0; }
.ghpm-mirror-priority { color: var(--dsw-alias-label-secondary); font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.85em; }
.ghpm-mirror-order { display: flex; align-items: center; gap: 4px; }
.ghpm-icon-button { padding: 2px 8px; min-width: 28px; line-height: 1.3; }
.ghpm-button { appearance: none; font: inherit; color: inherit; background: none; border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; padding: 6px 12px; line-height: 1.4; cursor: pointer; }
.ghpm-button:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
.ghpm-button:focus-visible, .ghpm-button-small:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.ghpm-button:disabled { opacity: 0.55; cursor: default; }
.ghpm-button-small { padding: 4px 10px; font-size: 0.9em; }
.ghpm-button-primary { color: var(--dsw-alias-brand-primary); border-color: var(--dsw-alias-brand-primary); }
.ghpm-badge { display: inline-flex; align-items: center; border: 1px solid var(--dsw-alias-border-l1); border-radius: 999px; padding: 1px 8px; font-size: 0.78em; line-height: 1.65; color: var(--dsw-alias-label-secondary); white-space: nowrap; }
.ghpm-badge-success { color: var(--dsw-alias-state-success-primary); border-color: var(--dsw-alias-state-success-primary); }
.ghpm-badge-warn { color: var(--dsw-alias-state-warn-primary); border-color: var(--dsw-alias-state-warn-primary); }
.ghpm-badge-danger { color: var(--dsw-alias-state-error-primary); border-color: var(--dsw-alias-state-error-primary); }
.ghpm-badge-info { color: var(--dsw-alias-brand-primary); border-color: var(--dsw-alias-brand-primary); }
.ghpm-badge-neutral { color: var(--dsw-alias-label-secondary); border-color: var(--dsw-alias-border-l1); }
.ghpm-badges { display: flex; align-items: center; justify-content: flex-end; gap: 6px; flex-wrap: wrap; min-width: 0; }
.ghpm-summary { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 10px; }
.ghpm-summary-card { border: 1px solid var(--dsw-alias-border-l1); border-radius: 12px; background: var(--dsw-alias-bg-layer-1); padding: 10px 12px; min-width: 0; }
.ghpm-summary-value { font-size: 1.4em; font-weight: 600; font-variant-numeric: tabular-nums; color: var(--dsw-alias-label-primary); }
.ghpm-summary-label { margin-top: 2px; color: var(--dsw-alias-label-secondary); font-size: 0.84em; overflow-wrap: anywhere; }
.ghpm-card-list { list-style: none; display: flex; flex-direction: column; gap: 10px; margin: 0; padding: 0; }
.ghpm-card { border: 1px solid var(--dsw-alias-border-l1); border-radius: 12px; background: var(--dsw-alias-bg-layer-1); padding: 14px; min-width: 0; }
.ghpm-card-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.ghpm-card-title { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; min-width: 0; }
.ghpm-name { font-weight: 600; overflow-wrap: anywhere; }
.ghpm-version { color: var(--dsw-alias-label-secondary); font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.9em; white-space: nowrap; }
.ghpm-meta { display: flex; flex-direction: column; gap: 3px; margin-top: 8px; color: var(--dsw-alias-label-secondary); font-size: 0.9em; }
.ghpm-meta code { color: var(--dsw-alias-label-primary); }
.ghpm-state { display: flex; flex-direction: column; gap: 8px; border: 1px dashed var(--dsw-alias-border-l2); border-radius: 12px; padding: 16px; background: var(--dsw-alias-bg-layer-1); }
.ghpm-state-title { font-weight: 600; }
.ghpm-state-body { margin: 0; color: var(--dsw-alias-label-secondary); }
.ghpm-skeleton-list { display: flex; flex-direction: column; gap: 8px; }
.ghpm-skeleton { border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; padding: 12px; display: flex; flex-direction: column; gap: 8px; animation: ghpm-pulse 1.4s ease-in-out infinite; }
.ghpm-skeleton-line { height: 10px; border-radius: 999px; background: var(--dsw-alias-border-l1); width: 100%; }
.ghpm-skeleton-line-short { width: 45%; }
@keyframes ghpm-pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.5; } }
.ghpm-error-box { border: 1px solid var(--dsw-alias-state-error-primary); border-radius: 12px; padding: 12px; color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-1); }
.ghpm-error-inline { padding: 8px 10px; border-style: dashed; }
.ghpm-error-title { font-weight: 600; color: var(--dsw-alias-state-error-primary); }
.ghpm-error-line { margin-top: 4px; overflow-wrap: anywhere; }
.ghpm-error-label { color: var(--dsw-alias-label-secondary); }
.ghpm-error-code { color: var(--dsw-alias-state-error-primary); }
.ghpm-error-actions { display: flex; gap: 8px; margin-top: 8px; }
.ghpm-error-text { color: var(--dsw-alias-state-error-primary); }
.ghpm-diagnostic { margin: 4px 0 0; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--dsw-alias-label-secondary); font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.8em; }
.ghpm-warning { color: var(--dsw-alias-state-warn-primary); }
.ghpm-note { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 0.9em; }
.ghpm-panels { display: flex; flex-direction: column; gap: 12px; }
.ghpm-panel { display: flex; flex-direction: column; gap: 10px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 12px; padding: 14px; background: var(--dsw-alias-bg-layer-1); min-width: 0; }
.ghpm-section-title { margin: 0; font-size: 1em; font-weight: 600; }
.ghpm-fields { display: grid; grid-template-columns: minmax(140px, 180px) minmax(0, 1fr); gap: 6px 14px; margin: 0; }
.ghpm-field-label { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 0.9em; }
.ghpm-field-value { margin: 0; min-width: 0; overflow-wrap: anywhere; }
.ghpm-mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.9em; overflow-wrap: anywhere; }
.ghpm-ops { list-style: none; display: flex; flex-direction: column; gap: 8px; margin: 0; padding: 0; }
.ghpm-op { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 0.9em; }
.ghpm-op-meta { color: var(--dsw-alias-label-secondary); }
.ghpm-op-error { color: var(--dsw-alias-state-error-primary); }
.ghpm-row-actions { display: flex; justify-content: flex-end; align-items: flex-start; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
.ghpm-row-actions:empty { display: none; }
.ghpm-inline-action { display: flex; flex-direction: column; gap: 8px; align-items: flex-end; min-width: 0; }
.ghpm-row-actions > .ghpm-inline-action-open { flex: 1 1 100%; align-items: stretch; }
.ghpm-action-stack { display: flex; flex-direction: column; gap: 10px; }
.ghpm-action-stack .ghpm-inline-action { width: 100%; align-items: flex-start; }
.ghpm-action-stack .ghpm-inline-action > .ghpm-action-panel,
.ghpm-action-stack .ghpm-inline-action > .ghpm-inline-panel,
.ghpm-action-stack .ghpm-inline-action > .ghpm-success-box { width: 100%; }
.ghpm-action-panel, .ghpm-inline-panel { display: flex; flex-direction: column; gap: 10px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 12px; background: var(--dsw-alias-bg-layer-1); padding: 14px; min-width: 0; }
.ghpm-action-panel > .ghpm-inline-panel { border: 0; border-radius: 0; background: transparent; padding: 0; gap: 8px; }
.ghpm-panel-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.ghpm-form { display: flex; flex-direction: column; gap: 10px; }
.ghpm-form-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.ghpm-form-row { display: flex; align-items: center; gap: 8px; }
.ghpm-form-row .ghpm-input { flex: 1 1 auto; min-width: 0; }
.ghpm-form-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.ghpm-form-field-wide { grid-column: 1 / -1; }
.ghpm-form-label { color: var(--dsw-alias-label-secondary); font-size: 0.9em; }
.ghpm-form-hint { color: var(--dsw-alias-label-secondary); font-size: 0.82em; }
.ghpm-input { width: 100%; font: inherit; color: inherit; background: var(--dsw-alias-bg-layer-1); border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; padding: 6px 8px; line-height: 1.4; }
.ghpm-input:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.ghpm-input:disabled { opacity: 0.6; }
.ghpm-checkbox-field { display: flex; align-items: flex-start; gap: 8px; color: var(--dsw-alias-label-secondary); font-size: 0.9em; }
.ghpm-form-actions { display: flex; justify-content: flex-end; align-items: center; gap: 8px; flex-wrap: wrap; }
.ghpm-action-progress { display: flex; flex-direction: column; gap: 4px; width: 100%; }
.ghpm-action-progress-label { color: var(--dsw-alias-label-secondary); font-size: 0.9em; }
.ghpm-progress { position: relative; height: 4px; border-radius: 999px; overflow: hidden; background: var(--dsw-alias-border-l1); }
.ghpm-progress-bar { position: absolute; top: 0; bottom: 0; left: 0; border-radius: 999px; background: var(--dsw-alias-brand-primary); transition: width 0.2s ease; }
.ghpm-progress-indeterminate { width: 40%; animation: ghpm-progress-slide 1.2s ease-in-out infinite; }
@keyframes ghpm-progress-slide { 0% { left: -40%; } 100% { left: 100%; } }
.ghpm-progress-detailed { gap: 8px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; padding: 10px; background: var(--dsw-alias-bg-layer-1); }
.ghpm-progress-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
.ghpm-progress-speed { color: var(--dsw-alias-label-secondary); font-variant-numeric: tabular-nums; }
.ghpm-progress-percent { color: var(--dsw-alias-label-secondary); font-size: 0.85em; font-variant-numeric: tabular-nums; white-space: nowrap; }
.ghpm-progress-steps { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.ghpm-progress-step { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; font-size: 0.88em; }
.ghpm-progress-step-dot { width: 8px; height: 8px; border-radius: 50%; border: 1px solid var(--dsw-alias-border-l1); background: transparent; flex: 0 0 auto; align-self: center; }
.ghpm-progress-step-running .ghpm-progress-step-dot { border-color: var(--dsw-alias-brand-primary); background: var(--dsw-alias-brand-primary); }
.ghpm-progress-step-done .ghpm-progress-step-dot { border-color: var(--dsw-alias-state-success-primary); background: var(--dsw-alias-state-success-primary); }
.ghpm-progress-step-failed .ghpm-progress-step-dot { border-color: var(--dsw-alias-state-error-primary); background: var(--dsw-alias-state-error-primary); }
.ghpm-progress-step-label { font-weight: 500; }
.ghpm-progress-step-detail { color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; min-width: 0; }
.ghpm-progress-step-status { margin-left: auto; color: var(--dsw-alias-label-secondary); white-space: nowrap; }
.ghpm-progress-step-failed .ghpm-progress-step-status { color: var(--dsw-alias-state-error-primary); }
.ghpm-progress-step-done .ghpm-progress-step-status { color: var(--dsw-alias-state-success-primary); }
.ghpm-progress-log { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.ghpm-progress-log-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.ghpm-progress-log-path { color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.ghpm-progress-log-body { margin: 0; max-height: 220px; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; padding: 8px; background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-secondary); font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.78em; line-height: 1.45; }
.ghpm-update-options { width: 100%; min-width: 0; }
.ghpm-inline-row { display: flex; align-items: stretch; gap: 8px; min-width: 0; }
.ghpm-inline-row .ghpm-input { flex: 1 1 auto; min-width: 0; }
.ghpm-inline-row .ghpm-button { flex: 0 0 auto; white-space: nowrap; }
.ghpm-identify-result { display: flex; flex-direction: column; gap: 8px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; padding: 10px; background: var(--dsw-alias-bg-layer-1); min-width: 0; }
.ghpm-identify-repo { display: flex; align-items: baseline; gap: 6px; flex-wrap: wrap; min-width: 0; }
.ghpm-version-picker { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.ghpm-version-kinds { border-bottom: 1px solid var(--dsw-alias-border-l1); }
.ghpm-error-approve { display: flex; flex-direction: column; gap: 6px; margin-top: 8px; }
.ghpm-progress-log-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; }
.ghpm-mirrors { width: 100%; min-width: 0; }
.ghpm-mirror-list { list-style: none; display: flex; flex-direction: column; gap: 8px; margin: 0; padding: 0; }
.ghpm-mirror-item { display: flex; flex-direction: column; gap: 4px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; padding: 8px 10px; min-width: 0; }
.ghpm-mirror-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.ghpm-mirror-url { color: var(--dsw-alias-label-primary); overflow-wrap: anywhere; }
.ghpm-mirror-templates { display: flex; flex-direction: column; gap: 2px; color: var(--dsw-alias-label-secondary); }
.ghpm-mirror-actions { display: flex; justify-content: flex-end; gap: 8px; flex-wrap: wrap; margin-top: 4px; }
.ghpm-mirror-advanced { display: flex; flex-direction: column; gap: 8px; border: 1px dashed var(--dsw-alias-border-l1); border-radius: 8px; padding: 8px 10px; min-width: 0; }
.ghpm-mirror-advanced > summary { cursor: pointer; color: var(--dsw-alias-label-secondary); font-size: 0.9em; }
.ghpm-success-box { border: 1px solid var(--dsw-alias-state-success-primary); border-radius: 12px; padding: 12px; background: var(--dsw-alias-bg-layer-1); display: flex; flex-direction: column; gap: 6px; align-items: flex-start; }
.ghpm-success-title { font-weight: 600; color: var(--dsw-alias-state-success-primary); }
.ghpm-success-body { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 0.9em; }
.ghpm-plan-list { display: flex; flex-direction: column; gap: 4px; }
.ghpm-plan-subtitle { font-size: 0.9em; font-weight: 600; }
.ghpm-risk-list { margin: 0; padding-left: 18px; color: var(--dsw-alias-label-secondary); font-size: 0.9em; }
@media (max-width: 640px) {
  .ghpm-fields { grid-template-columns: 1fr; }
  .ghpm-form-grid { grid-template-columns: 1fr; }
  .ghpm-logs-body { grid-template-columns: 1fr; }
}
@media (prefers-reduced-motion: reduce) {
  .ghpm-skeleton, .ghpm-progress-indeterminate { animation: none; }
  .ghpm-progress-indeterminate { left: 0; width: 100%; opacity: 0.45; }
}
`;

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(
          () => ctx.locale.register(NS, dictionaries),
          'github-plugin-manager: locale',
        );
        const t = ctx.locale.bind(NS);

        ctx.slots.inject('plugins.tab', () => ctx.slots.register({
          name: 'plugins.tab',
          id: 'github-manager',
          order: 100,
          label: () => t('tab.title'),
          locale: NS,
        }, GitHubManagerTab));

        ctx.slots.inject('plugins.detail.section', () => ctx.slots.register({
          name: 'plugins.detail.section',
          id: 'github-source',
          order: 100,
          label: () => t('source.title'),
          locale: NS,
        }, GitHubSourceSection));
      },
    };
  },
});
