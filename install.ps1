#!/usr/bin/env pwsh
param(
  [Parameter(Mandatory = $true)]
  [string]$DestinationRoot
)

$ErrorActionPreference = "Stop"
if (-not (Test-Path (Join-Path $PSScriptRoot "SKILL.md"))) {
  throw "SKILL.md must sit beside install.ps1."
}
Copy-Item -Recurse -Force $PSScriptRoot $DestinationRoot
Write-Host "Installed navigator-compass to $DestinationRoot"
