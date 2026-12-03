# Compila el APK de Android con el NDK y el SDK ya instalados.
#
#   powershell -ExecutionPolicy Bypass -File scripts\android-build.ps1
#   powershell -ExecutionPolicy Bypass -File scripts\android-build.ps1 -Debug
#   powershell -ExecutionPolicy Bypass -File scripts\android-build.ps1 -Target all
#
# Para publicar en la Play Store usa -Aab en lugar del APK.
param(
    [string]$Target = "aarch64",
    [switch]$Debug,
    [switch]$Aab
)

$sdk = $env:ANDROID_HOME
if (-not $sdk) { $sdk = $env:ANDROID_SDK_ROOT }
if (-not $sdk) { $sdk = Join-Path $env:LOCALAPPDATA "Android\Sdk" }

if (-not (Test-Path $sdk)) {
    Write-Output "No encuentro el SDK de Android en $sdk. Define ANDROID_HOME."
    exit 2
}

$ndkRoot = Join-Path $sdk "ndk"
if (-not (Test-Path $ndkRoot)) {
    Write-Output "No hay ningún NDK instalado en $ndkRoot."
    exit 2
}

# El más nuevo instalado: los targets de Rust apuntan a la API 24.
$ndk = Get-ChildItem $ndkRoot -Directory |
    Sort-Object { [version]($_.Name -replace '[^0-9\.].*$', '') } -Descending |
    Select-Object -First 1

$env:ANDROID_HOME = $sdk
$env:ANDROID_SDK_ROOT = $sdk
$env:NDK_HOME = $ndk.FullName

Write-Output "sdk    : $sdk"
Write-Output "ndk    : $($ndk.FullName)"
Write-Output "target : $Target"

$arguments = @("android", "build", "--target", $Target)
if ($Debug) { $arguments += "--debug" }
if ($Aab) { $arguments += "--aab" } else { $arguments += "--apk" }

Push-Location (Join-Path $PSScriptRoot "..")
& .\node_modules\.bin\tauri.cmd @arguments
$code = $LASTEXITCODE
Pop-Location

exit $code
