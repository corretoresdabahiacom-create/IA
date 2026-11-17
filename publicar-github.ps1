<# Publica este projeto no seu GitHub. Uso:  .\publicar-github.ps1 -Repo multi-ia-cloudflare [-Privado]
   Precisa de git; com o GitHub CLI (gh) o repositório é criado sozinho. O login é seu (nenhum token passa por aqui). #>
param([string]$Repo = "multi-ia-cloudflare", [switch]$Privado)
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
if (-not (Get-Command git -ErrorAction SilentlyContinue)) { throw "Instale o git: winget install Git.Git" }
if (-not (Test-Path .git)) { git init -b main }
git add -A
git -c user.name="$(git config user.name)" commit -m "multi-ia-cloudflare: MCP multi-IA gratuito no Cloudflare" 2>$null
if (Get-Command gh -ErrorAction SilentlyContinue) {
  gh auth status 2>$null | Out-Null; if ($LASTEXITCODE -ne 0) { gh auth login }
  $vis = if ($Privado) { "--private" } else { "--public" }
  gh repo create $Repo $vis --source . --remote origin --push
} else {
  Write-Host "Sem o GitHub CLI: crie um repositório vazio em https://github.com/new (nome: $Repo) e rode:" -ForegroundColor Yellow
  Write-Host "  git remote add origin https://github.com/SEU-USUARIO/$Repo.git"
  Write-Host "  git push -u origin main"
}
