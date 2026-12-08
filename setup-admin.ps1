param([switch]$ResetPassword)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
if ($ResetPassword) {
    & (Join-Path $PSScriptRoot '.venv/Scripts/python.exe') -m backend.native_auth --reset-password
} else {
    & (Join-Path $PSScriptRoot '.venv/Scripts/python.exe') -m backend.native_auth
}
