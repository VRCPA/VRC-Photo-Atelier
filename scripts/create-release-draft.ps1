$ErrorActionPreference = 'Stop'
$tag = $env:RELEASE_TAG
if ($tag -notmatch '^v\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$') { throw 'Invalid release tag.' }
if (-not $env:GH_REPO -or -not $env:GH_TOKEN) { throw 'GitHub release environment is missing.' }
$files = @(Get-ChildItem -LiteralPath release -Filter 'RPS-Setup-*.exe')
if ($files.Count -ne 1 -or -not (Test-Path -LiteralPath release/SHA256SUMS.txt)) {
  throw 'Installer or checksum is missing.'
}

# Reruns can update a draft, but never overwrite an already published version.
$existing = & gh release view $tag --json isDraft 2>$null
if ($LASTEXITCODE -eq 0) {
  if (-not ($existing | ConvertFrom-Json).isDraft) { throw 'This version is already published. Use a new version tag.' }
  & gh release upload $tag $files[0].FullName release/SHA256SUMS.txt --clobber
} else {
  $releaseArgs = @('release', 'create', $tag, $files[0].FullName, 'release/SHA256SUMS.txt', '--draft', '--verify-tag', '--generate-notes', '--title', "Rom Photo Studio $tag")
  if ($tag.Contains('-')) { $releaseArgs += '--prerelease' }
  & gh @releaseArgs
}
if ($LASTEXITCODE -ne 0) { throw 'Could not create or update the Release draft.' }

