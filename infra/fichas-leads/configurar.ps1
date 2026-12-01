# Publica o Apps Script "Undercut — Fichas de leads" (envia as fichas SÓ para o seu Gmail) e liga ao Undercut.
#
#   1. Gera o token (uma vez) em zz_token.js — fora do git, nunca exibido
#   2. Envia o código para o Apps Script (clasp push) e publica o app da web (clasp deploy)
#   3. Grava LEADS_MAIL_URL e LEADS_MAIL_TOKEN na Vercel (Production)
#   4. Abre o editor para você clicar em Executar → autorizar (só na primeira vez)
#
# Uso (na pasta do projeto):  npm run fichas:configurar

$ErrorActionPreference = 'Continue'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$root = Resolve-Path (Join-Path $here '..\..')
$tokenFile = Join-Path $here 'zz_token.js'
$deployFile = Join-Path $here '.deploy.json'
function Write-Step($t) { Write-Host "`n==> $t" -ForegroundColor Cyan }

if (-not (Test-Path $tokenFile)) {
  Write-Step 'Gerando o token (não será exibido)'
  $b = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
  $tok = ([BitConverter]::ToString($b) -replace '-', '').ToLower()
  "var UNDERCUT_TOKEN_ = '$tok'" | Set-Content -Path $tokenFile -Encoding ascii
}
$token = ((Get-Content $tokenFile -Raw) -replace "(?s).*'([0-9a-f]{64})'.*", '$1').Trim()

Write-Step 'Enviando o código para o Apps Script'
Push-Location $here
npx @google/clasp push --force
if ($LASTEXITCODE -ne 0) { Pop-Location; throw 'clasp push falhou — veja acima (rode "npx @google/clasp login" se pedir).' }

Write-Step 'Publicando o app da web'
$prev = $null
if (Test-Path $deployFile) { $prev = (Get-Content $deployFile -Raw | ConvertFrom-Json).deploymentId }
if ($prev) { $out = npx @google/clasp create-deployment -i $prev -d "Undercut fichas $(Get-Date -Format 'yyyy-MM-dd HH:mm')" 2>&1 }
else { $out = npx @google/clasp create-deployment -d "Undercut fichas $(Get-Date -Format 'yyyy-MM-dd HH:mm')" 2>&1 }
Pop-Location
$m = [regex]::Match(($out -join "`n"), 'AKfy[\w-]+')
if (-not $m.Success) { Write-Host ($out -join "`n"); throw 'Não consegui ler o id da publicação (veja acima).' }
$id = $m.Value
$url = "https://script.google.com/macros/s/$id/exec"
@{ deploymentId = $id; url = $url } | ConvertTo-Json | Set-Content -Path $deployFile -Encoding ascii
Write-Host "Publicado: $url" -ForegroundColor Green

Write-Step 'Gravando na Vercel (Production)'
Set-Location $root
foreach ($name in 'LEADS_MAIL_URL', 'LEADS_MAIL_TOKEN') { npx vercel env rm $name production --yes *> $null }
$url | npx vercel env add LEADS_MAIL_URL production *> $null
$token | npx vercel env add LEADS_MAIL_TOKEN production *> $null
Write-Host 'Variáveis gravadas (valores não exibidos).' -ForegroundColor Green

Write-Step 'Autorize o envio de e-mail (só na primeira vez)'
Write-Host 'Vai abrir o editor do Apps Script. Escolha a função "autorizar" no topo e clique em Executar.' -ForegroundColor Yellow
Write-Host 'O Google pede para escolher sua conta → Avançado → Acessar (não seguro) → Permitir. É o seu próprio script.' -ForegroundColor Yellow
Push-Location $here; npx @google/clasp open-script; Pop-Location
Write-Host "`nDepois de autorizar, rode:  npm run fichas:teste" -ForegroundColor Green
