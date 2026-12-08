param([int]$Port = 18082)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$python = Join-Path $PSScriptRoot '.venv/Scripts/python.exe'
if (!(Test-Path -LiteralPath $python)) { throw 'Create .venv and install requirements.txt first. See README.md.' }
if (!(Test-Path -LiteralPath (Join-Path $PSScriptRoot 'frontend/dist/index.html'))) { throw 'Build the frontend first: cd frontend; npm ci; npm run build. See README.md.' }
$config = Join-Path $PSScriptRoot '.env'
if (Test-Path -LiteralPath $config) {
    foreach ($line in Get-Content -LiteralPath $config) {
        if ($line.Trim() -match '^(SGL_AUTH_DB|FRONTEND_ALLOWED_ORIGINS|SGL_AI_ENABLED|SGL_AI_STOCK_ENABLED|CLOUDFLARE_ACCOUNT_ID|CLOUDFLARE_AI_TOKEN|CLOUDFLARE_AI_MODEL)=(.*)$') {
            [Environment]::SetEnvironmentVariable($Matches[1], $Matches[2].Trim(), 'Process')
        }
    }
}
$env:SGL_AUTH_MODE = 'native'
Write-Host "Starting SGL at http://127.0.0.1:$Port. Press Ctrl+C to stop."
& $python -m uvicorn backend.main:app --host 127.0.0.1 --port $Port
