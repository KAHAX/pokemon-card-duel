param([Parameter(Mandatory=$true)][string]$Site,[Parameter(Mandatory=$true)][string]$Sdk,[Parameter(Mandatory=$true)][string]$OutputFile)
$ErrorActionPreference = "Stop"
$root = Join-Path $env:USERPROFILE '.android\pokeduel-offline-signing'
$keys = Join-Path $root 'pokeduel.p12'
$secret = Join-Path $root 'password.dpapi'
if ([string]::IsNullOrEmpty($env:JAVA_HOME)) {throw 'Set JAVA_HOME to JDK 17.'}
if (-not (Test-Path -LiteralPath $root)) {
  New-Item -ItemType Directory -Path $root | Out-Null
}
if (-not (Test-Path -LiteralPath $secret)){
  if (Test-Path -LiteralPath $keys){throw 'Signing password unavailable, keeping existing keystore unchanged.'}
  $random = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  $buffer = New-Object byte[] 36
  $random.GetBytes($buffer)
  $random.Dispose()
  $pass = ConvertTo-SecureString -AsPlainText -Force -String ([Convert]::ToBase64String($buffer))
  ConvertFrom-SecureString -SecureString $pass | Set-Content -LiteralPath $secret -Encoding ascii
}
$protected = Get-Content -LiteralPath $secret | ConvertTo-SecureString
$local = New-Object System.Net.NetworkCredential('apk',$protected)
$env:DUEL_SIGN_PASS = $local.Password
try {
  if (-not (Test-Path -LiteralPath $keys)) {
    & "$env:JAVA_HOME\bin\keytool.exe" -genkeypair -keystore $keys -storetype PKCS12 -alias pokeduel -keyalg RSA -keysize 3072 -validity 12000 -storepass:env DUEL_SIGN_PASS -keypass:env DUEL_SIGN_PASS -dname 'CN=KAHAX Offline App'
    if ($LASTEXITCODE -ne 0){throw 'Keystore setup failed'}
  }
  $params = @("$PSScriptRoot\build.py", $Site, $Sdk, $keys, '--output', $OutputFile)
  python.exe -X utf8 @params
  if ($LASTEXITCODE -ne 0){throw 'APK build failed'}
} finally { Remove-Item Env:DUEL_SIGN_PASS -ErrorAction SilentlyContinue; $local = $null }
