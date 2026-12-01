# Liga o Radar de leads 24 h em servidores gratuitos (sem o seu PC):
#
#   1. Gera a chave do relógio (uma vez) em zz_token.js — fora do git, nunca exibida
#   2. Envia o código ao Apps Script (gatilho de 5 em 5 min → /api/cron/leads) e atualiza a publicação
#   3. Grava CRON_TICK_SECRET na Vercel (Production)
#   4. Grava RADAR_TICK_SECRET (segredo) e RADAR_WS (variável) no GitHub → importação mensal da Receita
#   5. Abre o editor: escolha "ligarRelogio" e clique em Executar (autoriza e liga o gatilho)
#
# Uso (na pasta do projeto):  npm run radar:ligar
# Depois de mudar a chave, faça um novo deploy de produção para a Vercel enxergar o valor novo.

$ErrorActionPreference = 'Continue'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$root = Resolve-Path (Join-Path $here '..\..')
$tokenFile = Join-Path $here 'zz_token.js'
$deployFile = Join-Path $here '.deploy.json'
$ws = 'odkalakbhdobajojeclchmgfndipgiak-options-html'
function Write-Step($t) { Write-Host "`n==> $t" -ForegroundColor Cyan }

if (-not (Test-Path $tokenFile)) { throw 'Rode antes: npm run fichas:configurar' }
$content = Get-Content $tokenFile -Raw
if ($content -notmatch "UNDERCUT_TICK_ = '([0-9a-f]{64})'") {
  Write-Step 'Gerando a chave do relógio (não será exibida)'
  $b = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
  $t = ([BitConverter]::ToString($b) -replace '-', '').ToLower()
  "var UNDERCUT_TICK_ = '$t'" | Add-Content -Path $tokenFile -Encoding ascii
  $content = Get-Content $tokenFile -Raw
}
$tick = [regex]::Match($content, "UNDERCUT_TICK_ = '([0-9a-f]{64})'").Groups[1].Value

Write-Step 'Enviando o código para o Apps Script'
Push-Location $here
npx @google/clasp push --force
if ($LASTEXITCODE -ne 0) { Pop-Location; throw 'clasp push falhou — veja acima.' }
if (Test-Path $deployFile) {
  $prev = (Get-Content $deployFile -Raw | ConvertFrom-Json).deploymentId
  npx @google/clasp create-deployment -i $prev -d "Undercut fichas + relógio $(Get-Date -Format 'yyyy-MM-dd HH:mm')" *> $null
}
Pop-Location

Write-Step 'Gravando CRON_TICK_SECRET na Vercel (Production)'
Set-Location $root
npx vercel env rm CRON_TICK_SECRET production --yes *> $null
$tick | npx vercel env add CRON_TICK_SECRET production *> $null
if ($LASTEXITCODE -ne 0) { throw 'Não consegui gravar na Vercel (rode "npx vercel login").' }

Write-Step 'Gravando o segredo e o workspace no GitHub (importação mensal da Receita)'
gh secret set RADAR_TICK_SECRET --body $tick  # --body: o pipe do PowerShell 5 acrescenta BOM
if ($LASTEXITCODE -ne 0) { throw 'Não consegui gravar o segredo no GitHub (rode "gh auth login").' }
gh variable set RADAR_WS --body $ws
Write-Host 'Chaves gravadas (valores não exibidos).' -ForegroundColor Green

Write-Step 'Ligue o relógio (só na primeira vez)'
Write-Host 'No editor que vai abrir: escolha a função "ligarRelogio" no topo e clique em Executar.' -ForegroundColor Yellow
Write-Host 'O Google pede permissão nova (acessar serviço externo e gatilhos) → Avançado → Acessar → Permitir.' -ForegroundColor Yellow
Push-Location $here; npx @google/clasp open-script; Pop-Location
