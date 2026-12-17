<#
.SYNOPSIS
  Syncs local Reading OS state (vault/data -> config/reading-context.json)
  and pushes it to GitHub so the 09:00 cloud Finance Radar always reflects
  your latest active books, Munger blind spots, and Sprint topic watches.
#>
$ErrorActionPreference = "Stop"
$radarDir = Split-Path -Parent $PSScriptRoot
Set-Location $radarDir

node scripts/bridge-to-reading.mjs --sync-context
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

$remote = git remote 2>$null
if (-not $remote) {
  Write-Host "Context snapshot updated locally. Add a GitHub remote first to enable cloud push." -ForegroundColor Yellow
  exit 0
}

git pull --rebase origin main
git add config/reading-context.json
$diff = git diff --cached --name-only
if ($diff) {
  git commit -m "chore: sync Reading OS context snapshot [skip ci]"
  git push origin main
  Write-Host "Synced Reading OS context to GitHub successfully!" -ForegroundColor Green
} else {
  Write-Host "Reading OS context is already up to date on GitHub." -ForegroundColor Cyan
}
