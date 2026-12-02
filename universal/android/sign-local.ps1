# Sign the unsigned release APK with a stable key for this Windows user.
param([string]$Sdk = $env:ANDROID_HOME)
$ErrorActionPreference = 'Stop'
if (!$Sdk) { throw 'Set ANDROID_HOME to the Android SDK directory first.' }
$signer = Join-Path $Sdk 'build-tools/35.0.0/apksigner.bat'
$releaseDir = Join-Path $PSScriptRoot 'app/build/outputs/apk/release'
$inputApk = Join-Path $releaseDir 'app-release-unsigned.apk'
if (!(Test-Path -LiteralPath $inputApk)) { throw 'Build assembleRelease first.' }
$keyDir = Join-Path $env:USERPROFILE '.android/peak-distance-personal'
$keyFile = Join-Path $keyDir 'signing.p12'
$secretFile = Join-Path $keyDir 'pass.dpapi'
New-Item -ItemType Directory -Force $keyDir | Out-Null
if ((Test-Path $keyFile) -xor (Test-Path $secretFile)) { throw 'Incomplete signing credentials. Recover the original signing key and password before signing an update.' }
try {
    if (!(Test-Path $keyFile)) {
        $bytes = New-Object byte[] 32
        $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
        try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
        $env:PD_PACKAGE_SIGN_PASS = [Convert]::ToBase64String($bytes)
        $secret = ConvertTo-SecureString $env:PD_PACKAGE_SIGN_PASS -AsPlainText -Force
        $secret | ConvertFrom-SecureString | Set-Content -LiteralPath $secretFile
        & keytool -genkeypair -storetype PKCS12 -keystore $keyFile -alias peak-distance -keyalg RSA -keysize 3072 -validity 10000 -dname 'CN=Peak Distance Personal' -storepass:env PD_PACKAGE_SIGN_PASS -keypass:env PD_PACKAGE_SIGN_PASS
        if ($LASTEXITCODE -ne 0) { throw 'Could not create the personal signing key.' }
    } else {
        $secret = Get-Content -Raw -LiteralPath $secretFile
        $credential = [PSCredential]::new('signing', (ConvertTo-SecureString $secret.Trim()))
        $env:PD_PACKAGE_SIGN_PASS = $credential.GetNetworkCredential().Password
    }
    $outputApk = Join-Path $releaseDir 'PeakDistance.apk'
    & $signer sign --ks $keyFile --ks-pass env:PD_PACKAGE_SIGN_PASS --out $outputApk $inputApk
    if ($LASTEXITCODE -ne 0) { throw 'Could not sign APK.' }
    & $signer verify --verbose $outputApk
    if ($LASTEXITCODE -ne 0) { throw 'Invalid APK signature.' }
    Write-Output $outputApk
} finally {
    Remove-Item Env:PD_PACKAGE_SIGN_PASS -ErrorAction SilentlyContinue
}
