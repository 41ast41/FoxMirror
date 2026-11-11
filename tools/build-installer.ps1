# Builds the helper and FoxMirror-Setup-<version>.exe into dist\.
# Needs Rust (cargo) and Inno Setup (ISCC) on PATH.
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent

$version = (Get-Content "$root\extension\manifest.json" -Raw | ConvertFrom-Json).version
$crateVersion = (Select-String -Path "$root\helper\Cargo.toml" -Pattern '^version\s*=\s*"(.+)"').Matches[0].Groups[1].Value
if ($version -ne $crateVersion) {
    throw "Version mismatch: extension/manifest.json is $version but helper/Cargo.toml is $crateVersion"
}

$targetDir = if ($env:CARGO_TARGET_DIR) { $env:CARGO_TARGET_DIR } else { "$root\helper\target" }
Push-Location "$root\helper"
try {
    cargo build --release
    if ($LASTEXITCODE) { throw 'cargo build failed' }
} finally {
    Pop-Location
}

$exe = Join-Path $targetDir 'release\foxmirror-host.exe'
ISCC "/DAppVersion=$version" "/DHelperExe=$exe" "$root\installer\foxmirror.iss"
if ($LASTEXITCODE) { throw 'Inno Setup failed' }

Get-Item "$root\dist\FoxMirror-Setup-$version.exe"
