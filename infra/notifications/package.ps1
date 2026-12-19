$ErrorActionPreference = "Stop"
$repositoryRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$distributionDirectory = Join-Path $PSScriptRoot "dist"
$bundlePath = Join-Path $distributionDirectory "index.mjs"
$archivePath = Join-Path $distributionDirectory "notification-checker.zip"
$esbuildPath = Join-Path $repositoryRoot "node_modules\.bin\esbuild.cmd"

New-Item -ItemType Directory -Path $distributionDirectory -Force | Out-Null
Push-Location $repositoryRoot
try {
    & $esbuildPath "infra/notifications/checker.mjs" --bundle --platform=node --target=node22 --format=esm "--outfile=$bundlePath"
    if ($LASTEXITCODE -ne 0) { throw "Could not bundle the notification worker." }
} finally {
    Pop-Location
}

Compress-Archive -Path $bundlePath -DestinationPath $archivePath -Force
Write-Output "Created $archivePath"
