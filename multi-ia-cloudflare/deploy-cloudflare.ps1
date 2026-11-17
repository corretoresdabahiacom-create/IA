<#
 Publica TUDO de graça (sem cartão):
   • Cloudflare Workers  → MCP + painel (plano Free; Workers AI e KV incluídos)
   • Hugging Face Space  → llamafile (opcional; CPU grátis)
 Pré-requisitos: Node 20+, conta grátis no Cloudflare e (opcional) no Hugging Face. Nenhum pede cartão.
 Uso:  .\deploy-cloudflare.ps1                       (só o Worker)
       .\deploy-cloudflare.ps1 -HfUser seu-usuario   (Worker + llamafile no Hugging Face)
#>
param([string]$HfUser = "", [string]$SpaceName = "llamafile-qwen3")
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw "Instale o Node.js 20+: winget install OpenJS.NodeJS.LTS" }
function Rand-Token { $b = New-Object byte[] 32; (New-Object System.Security.Cryptography.RNGCryptoServiceProvider).GetBytes($b); [Convert]::ToBase64String($b).Replace("+","-").Replace("/","_").TrimEnd("=") }

Write-Host "1/5 Instalando dependências..." -ForegroundColor Cyan
npm install
Write-Host "2/5 Login no Cloudflare (abre o navegador; é grátis e não pede cartão)..." -ForegroundColor Cyan
npx wrangler whoami 2>$null | Out-Null
if ($LASTEXITCODE -ne 0) { npx wrangler login }

$token = Rand-Token
$lfKey = Rand-Token
$lfUrl = ""
if ($HfUser -ne "") {
  Write-Host "3/5 llamafile no Hugging Face Space ($HfUser/$SpaceName)..." -ForegroundColor Cyan
  if (-not (Get-Command git -ErrorAction SilentlyContinue)) { throw "Instale o git para publicar o Space." }
  Write-Host "   Crie o Space (Docker, 'Blank', CPU basic, público) em https://huggingface.co/new-space com o nome $SpaceName." -ForegroundColor Yellow
  Read-Host "   Depois de criar, aperte ENTER"
  $dir = Join-Path $env:TEMP "hf-$SpaceName"; if (Test-Path $dir) { Remove-Item -Recurse -Force $dir }
  git clone "https://huggingface.co/spaces/$HfUser/$SpaceName" $dir
  Copy-Item hf-space\* $dir -Recurse -Force
  Push-Location $dir; git add -A; git commit -m "llamafile Qwen3" | Out-Null; git push; Pop-Location
  Write-Host "   Agora no Space: Settings > Variables and secrets > New secret  LLAMAFILE_API_KEY = $lfKey" -ForegroundColor Yellow
  Read-Host "   Depois de salvar o secret, aperte ENTER"
  $lfUrl = "https://$($HfUser.ToLower())-$($SpaceName.ToLower()).hf.space"
}

Write-Host "4/5 Publicando o Worker..." -ForegroundColor Cyan
function Set-Var($name, $value) { $c = Get-Content wrangler.jsonc -Raw; $c = [regex]::Replace($c, "(`"$name`":\s*)`"[^`"]*`"", "`$1`"$value`""); Set-Content wrangler.jsonc $c -Encoding UTF8 }
if ($lfUrl -ne "") { Set-Var "LLAMAFILE_URL" $lfUrl }
$o = (npx wrangler deploy 2>&1 | Tee-Object -Variable log | Out-String)
$url = [regex]::Match($o, "https://[\w.-]+\.workers\.dev").Value
if ($url -ne "") { Set-Var "PUBLIC_URL" $url; npx wrangler deploy | Out-Null }
Write-Host "5/5 Segredos..." -ForegroundColor Cyan
$token | npx wrangler secret put MCP_AUTH_TOKEN
if ($lfUrl -ne "") { $lfKey | npx wrangler secret put LLAMAFILE_API_KEY }
Write-Host ""
Write-Host "PRONTO!" -ForegroundColor Green
Write-Host "  Abra o endereço *.workers.dev mostrado acima, clique em ⚙️ Token e cole:"
Write-Host "  TOKEN: $token" -ForegroundColor Yellow
Write-Host "  Endereço: $url"
Write-Host "  Claude Code: claude mcp add --transport http multi-ia $url/mcp --header `"Authorization: Bearer $token`""
Write-Host "  Chaves grátis opcionais:  npx wrangler secret put GEMINI_API_KEY   (aistudio.google.com, sem cartão; necessária p/ voz em português)"
Write-Host "                            npx wrangler secret put GROQ_API_KEY"
