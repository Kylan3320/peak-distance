param([string]$Adb, [string]$Device, [string]$WebExt)
$ErrorActionPreference = 'Stop'
$extensionDir = Join-Path $PSScriptRoot '../../.output/firefox-android/extension'
if (!(Test-Path -LiteralPath (Join-Path $extensionDir 'manifest.json'))) {
    & node (Join-Path $PSScriptRoot 'build.mjs')
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}
if (!$Adb) {
    $command = Get-Command adb -ErrorAction SilentlyContinue
    if ($command) { $Adb = $command.Source }
    elseif ($env:ANDROID_HOME) { $Adb = Join-Path $env:ANDROID_HOME 'platform-tools/adb.exe' }
    else { $Adb = Join-Path $env:LOCALAPPDATA 'Android/Sdk/platform-tools/adb.exe' }
}
if (!(Test-Path -LiteralPath $Adb)) { throw '请用 -Adb 指定 Android SDK 的 adb.exe 路径。' }
$phones = @(& $Adb devices | ForEach-Object { if ($_ -match '^([^\s]+)\s+device$') { $Matches[1] } })
if (!$Device) {
    if ($phones.Count -ne 1) { throw '请连接手机并授权 USB 调试。如有多台设备，使用 -Device 指定 adb devices 显示的序列号。' }
    $Device = $phones[0]
}
if ($phones -notcontains $Device) { throw '所选安卓设备尚未连接或尚未授权 USB 调试。' }
$arguments = @('run', '--target', 'firefox-android', '--android-device', $Device,
    '--adb-bin', $Adb, '--firefox-apk', 'org.mozilla.firefox', '--source-dir', $extensionDir, '--no-reload')
if ($WebExt) { & $WebExt @arguments }
else { & npx.cmd --yes --package=web-ext@10.8.0 web-ext @arguments }
exit $LASTEXITCODE
