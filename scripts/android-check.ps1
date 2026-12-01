# Prepara el entorno del NDK y comprueba el núcleo para Android.
# Uso:  powershell -ExecutionPolicy Bypass -File scripts\android-check.ps1 [target]
param(
    [string]$Target = "aarch64-linux-android"
)

$sdk = "C:\Users\abydi\AppData\Local\Android\Sdk"
$ndk = Join-Path $sdk "ndk\27.0.12077973"
$bin = Join-Path $ndk "toolchains\llvm\prebuilt\windows-x86_64\bin"

if (-not (Test-Path $ndk)) {
    Write-Output "No encuentro el NDK en $ndk"
    exit 2
}

$env:ANDROID_HOME = $sdk
$env:ANDROID_SDK_ROOT = $sdk
$env:NDK_HOME = $ndk

# API 24 es el mínimo de Tauri 2 en Android.
$triple = $Target -replace "-", "_"
$clang = Join-Path $bin "aarch64-linux-android24-clang.cmd"
if ($Target -like "armv7*") { $clang = Join-Path $bin "armv7a-linux-androideabi24-clang.cmd" }
if ($Target -like "x86_64*") { $clang = Join-Path $bin "x86_64-linux-android24-clang.cmd" }

Set-Item -Path "env:CC_$triple" -Value $clang
Set-Item -Path "env:CXX_$triple" -Value $clang
Set-Item -Path "env:AR_$triple" -Value (Join-Path $bin "llvm-ar.exe")

$linkerVar = "CARGO_TARGET_" + $Target.ToUpper().Replace("-", "_") + "_LINKER"
Set-Item -Path "env:$linkerVar" -Value $clang

Write-Output "target : $Target"
Write-Output "cc     : $clang"
Write-Output "linker : $linkerVar"

Push-Location (Join-Path $PSScriptRoot "..\src-tauri")
# Sin ErrorActionPreference=Stop: cargo escribe en stderr y PowerShell lo
# convertiría en excepción antes de leer el código de salida.
$output = & cargo check --target $Target --message-format short 2>&1 | Out-String
$code = $LASTEXITCODE
Pop-Location

Write-Output $output
Write-Output "EXIT=$code"
