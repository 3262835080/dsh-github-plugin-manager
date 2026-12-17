import { metadataOf } from './util.js'
import { githubRepositoryFromMetadata, parseGitHubFromSource, parseGitHubSourcePin } from './url.js'
import { nativeUpdateKind } from './native-update.js'
import { readInstalledManifestSync } from './staging.js'

export const SELF_NAME = 'dsh-github-plugin-manager'

function repositoryCandidate(metadata) {
  if (metadata === null) return null
  const fromRepository = githubRepositoryFromMetadata(metadata.repository, null)
  if (fromRepository !== null) return { url: fromRepository.canonicalRepoUrl, from: 'manifest.repository' }
  const fromHomepage = githubRepositoryFromMetadata(null, metadata.homepage)
  if (fromHomepage !== null) return { url: fromHomepage.canonicalRepoUrl, from: 'manifest.homepage' }
  return null
}

/**
 * Combine native bundle facts, installed package metadata, and the plugin's sidecar ledger.
 * Pure/read-only: it never writes a manifest, ledger record, or profile file.
 *
 * @param {{
 *   bundles: readonly any[],
 *   profileDir: string,
 *   sources?: readonly any[],
 *   manifestReader?: (bundleName: string) => any | null,
 *   mirrors?: readonly any[],
 * }} options
 */
export function scanBundles(options) {
  const sources = new Map((options.sources ?? []).map(record => [record.bundleName, record]))
  const mirrors = Array.isArray(options.mirrors) ? options.mirrors : []
  const manifestReader = options.manifestReader ?? (name => readInstalledManifestSync(options.profileDir, name))
  const bundles = [...options.bundles]
    .filter(bundle => bundle.installed === true && bundle.availability === 'profile')
    .sort((a, b) => a.name.localeCompare(b.name))
  const entries = bundles.map(bundle => {
    const manifest = manifestReader(bundle.name)
    const metadata = manifest === null ? null : metadataOf(manifest)
    const githubSource = parseGitHubFromSource(bundle.source, mirrors)
    const githubSourcePin = parseGitHubSourcePin(bundle.source, mirrors)
    const record = sources.get(bundle.name) ?? null
    const isSelf = bundle.name === SELF_NAME
    const thirdParty = bundle.official !== true && !isSelf
    const updateKind = nativeUpdateKind(bundle)
    const candidate = repositoryCandidate(metadata)
    return {
      name: bundle.name,
      version: bundle.version ?? metadata?.version ?? null,
      enabled: bundle.enabled === true,
      installed: true,
      official: bundle.official === true,
      isSelf,
      thirdParty,
      source: bundle.source ?? null,
      hasGithubSource: githubSource !== null,
      githubSourceUrl: githubSource?.canonicalRepoUrl ?? null,
      nativeGithubSubdirectory: githubSourcePin?.subdirectory ?? '',
      nativeUpdateKind: updateKind,
      nativeUpdateEligible: updateKind !== null,
      readOnlyReason: bundle.readOnlyReason ?? null,
      removable: bundle.removable !== false,
      errorCode: bundle.error?.code ?? null,
      metadata,
      suggestedRepository: candidate,
      hasSourceRecord: record !== null,
      sourceRecordKind: record?.sourceKind ?? null,
      needsBackfill: thirdParty && githubSource === null && record === null,
    }
  })
  const thirdParty = entries.filter(entry => entry.thirdParty)
  return {
    entries,
    summary: {
      installedTotal: entries.length,
      thirdParty: thirdParty.length,
      withNativeGithubSource: thirdParty.filter(entry => entry.hasGithubSource).length,
      needingBackfill: entries.filter(entry => entry.needsBackfill).length,
      nativeUpdateEligible: thirdParty.filter(entry => entry.nativeUpdateEligible).length,
      sourceRecords: entries.filter(entry => entry.hasSourceRecord).length,
    },
  }
}
