$ErrorActionPreference = 'Stop'
$tag = $env:RELEASE_TAG
if ($tag -notmatch '^v\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$') { throw 'Invalid release tag.' }
if (-not $env:GH_REPO -or -not $env:GH_TOKEN) { throw 'GitHub release environment is missing.' }
$version = $tag.Substring(1)
$names = @("VRCPA-Setup-$version.exe", "VRCPA-$version-mac-arm64.dmg", "VRCPA-$version-mac-x64.dmg")
$files = @($names | ForEach-Object {
  $file = Join-Path release $_
  if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { throw "Installer is missing: $_" }
  Get-Item -LiteralPath $file
})
# Hash the actual downloaded artifacts and publish one combined checksum file.
$checksums = @($files | ForEach-Object {
  $hash = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
  "$hash  $($_.Name)"
})
$checksums | Set-Content -LiteralPath release/SHA256SUMS.txt -Encoding utf8NoBOM
$assets = @($files.FullName) + @('release/SHA256SUMS.txt')
if ($assets.Count -ne 4) {
  throw 'Expected three installers and one checksum file.'
}

# Reruns can update a draft, but never overwrite an already published version.
$existing = & gh release view $tag --json isDraft 2>$null
if ($LASTEXITCODE -eq 0) {
  if (-not ($existing | ConvertFrom-Json).isDraft) { throw 'This version is already published. Use a new version tag.' }
  & gh release upload $tag @assets --clobber
} else {
  $releaseArgs = @('release', 'create', $tag) + $assets + @('--draft', '--verify-tag', '--generate-notes', '--title', "VRC Photo Atelier $tag")
  if ($tag.Contains('-')) { $releaseArgs += '--prerelease' }
  & gh @releaseArgs
}
if ($LASTEXITCODE -ne 0) { throw 'Could not create or update the Release draft.' }

