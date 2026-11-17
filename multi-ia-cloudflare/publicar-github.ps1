<# Envia este projeto para o seu repositório do GitHub.
   Uso:  .\publicar-github.ps1
   O login é seu: na primeira vez o Git abre o navegador (Git Credential Manager) — nenhum token passa por aqui. #>
param([string]$Remoto = "https://github.com/corretoresdabahiacom-create/IA.git")
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
if (-not (Get-Command git -ErrorAction SilentlyContinue)) { throw "Instale o git: winget install Git.Git" }
if (-not (git config user.name)) { Write-Host "Configure seu nome/e-mail uma vez:  git config --global user.name 'Seu Nome'  e  git config --global user.email 'voce@email.com'" -ForegroundColor Yellow; exit 1 }
if (-not (Test-Path .git)) { git init -b main }
git add -A
git commit -m "multi-ia-cloudflare: MCP multi-IA gratuito no Cloudflare" 2>$null
git branch -M main
if (git remote 2>$null | Select-String -SimpleMatch "origin") { git remote set-url origin $Remoto } else { git remote add origin $Remoto }
git push -u origin main
Write-Host "Enviado: $Remoto" -ForegroundColor Green
