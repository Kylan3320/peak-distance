# Sign the Android extension for self-distribution using the developer's AMO account.
param([string]$WebExt)
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$output = Join-Path $repo '.output/firefox-android'
foreach ($name in 'WEB_EXT_API_KEY', 'WEB_EXT_API_SECRET') {
    if (![Environment]::GetEnvironmentVariable($name)) {
        $userValue = [Environment]::GetEnvironmentVariable($name, 'User')
        if (!$userValue) { throw "Configure $name in the current process or Windows user environment first." }
        [Environment]::SetEnvironmentVariable($name, $userValue, 'Process')
    }
}
& node (Join-Path $PSScriptRoot 'build.mjs') --review-source
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
$version = (Get-Content -Raw -Encoding UTF8 (Join-Path $output 'extension/manifest.json') | ConvertFrom-Json).version
$arguments = @('sign', '--channel', 'unlisted', '--source-dir', (Join-Path $output 'extension'),
    '--upload-source-code', (Join-Path $output "PeakDistance-Firefox-Android-$version-source.zip"),
    '--artifacts-dir', (Join-Path $output 'signed'))
if ($WebExt) { & $WebExt @arguments }
else { & npx.cmd --yes --package=web-ext@10.8.0 web-ext @arguments }
exit $LASTEXITCODE
