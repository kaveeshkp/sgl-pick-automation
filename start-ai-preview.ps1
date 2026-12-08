param([int]$Port = 18080)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$configPath = Join-Path $PSScriptRoot '.env.ai'
if (!(Test-Path -LiteralPath $configPath)) { throw 'Missing .env.ai configuration file.' }
foreach ($configLine in Get-Content -LiteralPath $configPath) {
    if ($configLine.Trim() -match '^(SGL_AI_ENABLED|SGL_AI_STOCK_ENABLED|CLOUDFLARE_ACCOUNT_ID|CLOUDFLARE_AI_TOKEN|CLOUDFLARE_AI_MODEL)=(.*)$') {
        [Environment]::SetEnvironmentVariable($Matches[1], $Matches[2].Trim(), 'Process')
    }
}
if ($env:SGL_AI_ENABLED -ne 'true' -or !$env:CLOUDFLARE_ACCOUNT_ID -or !$env:CLOUDFLARE_AI_TOKEN) {
    throw 'Fill Account ID and Workers AI token in .env.ai, set SGL_AI_ENABLED=true, then run again. Do not share the token in chat.'
}
$env:SGL_AUTH_MODE = 'native'
Write-Host "Starting SGL AI preview at http://127.0.0.1:$Port (suggestions only)."
& (Join-Path $PSScriptRoot '.venv/Scripts/python.exe') -m uvicorn backend.main:app --host 127.0.0.1 --port $Port
