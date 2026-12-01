# Liga o servidor do WhatsApp (Evolution API) no seu PC para TESTE e conecta o Undercut publicado a ele.
#
#   1. Gera as chaves (uma vez) em infra\evolution-local\.env  — nunca são exibidas nem commitadas
#   2. Sobe a Evolution API + Postgres no Docker
#   3. Abre um túnel gratuito (cloudflared) para a Vercel alcançar o seu PC
#   4. Cadastra EVOLUTION_API_URL, EVOLUTION_API_KEY e CRON_TICK_SECRET na Vercel (Production) e faz o redeploy
#   5. Relógio: chama /api/cron/whatsapp a cada 1 min (relatórios agendados + fichas do Radar de leads)
#
# Uso (na pasta do projeto):  powershell -ExecutionPolicy Bypass -File infra\evolution-local\iniciar-whatsapp.ps1
# Deixe esta janela aberta. Fechar = túnel cai = o Undercut perde o WhatsApp até rodar de novo.
# A cada execução o endereço do túnel muda, por isso o script reconfigura a Vercel sempre.

# 'Continue': no PowerShell 5, programas que escrevem na saída de erro (ex.: o cabeçalho da CLI da Vercel)
# virariam falha com 'Stop'. Cada etapa confere o código de saída ($LASTEXITCODE) e para com throw.
$ErrorActionPreference = 'Continue'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$root = Resolve-Path (Join-Path $here '..\..')
Set-Location $root
$envFile = Join-Path $here '.env'
$log = Join-Path $here 'tunel.log'

function Write-Step($t) { Write-Host "`n==> $t" -ForegroundColor Cyan }
function New-Secret { -join ((1..48) | ForEach-Object { '{0:x}' -f (Get-Random -Maximum 16) }) }

# 0) Docker ligado?
Write-Step 'Verificando o Docker'
docker info --format '{{.ServerVersion}}' *> $null
if ($LASTEXITCODE -ne 0) {
  Write-Host 'O Docker Desktop não está ligado. Abra o Docker Desktop, espere ficar "Running" e rode este script de novo.' -ForegroundColor Yellow
  exit 1
}

# 1) Chaves (uma vez só)
if (-not (Test-Path $envFile)) {
  Write-Step 'Gerando chaves (não serão exibidas)'
  $bytes = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  $apiKey = ([BitConverter]::ToString($bytes) -replace '-', '').ToLower()
  $bytes2 = New-Object byte[] 24; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes2)
  $pgPass = ([BitConverter]::ToString($bytes2) -replace '-', '').ToLower()
  "EVOLUTION_API_KEY=$apiKey`nPOSTGRES_PASSWORD=$pgPass" | Set-Content -Path $envFile -Encoding ascii
}
$vars = @{}
Get-Content $envFile | ForEach-Object { if ($_ -match '^([A-Z_]+)=(.+)$') { $vars[$matches[1]] = $matches[2] } }
$apiKey = $vars['EVOLUTION_API_KEY']
if (-not $vars['CRON_TICK_SECRET']) {
  $bytes3 = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes3)
  $vars['CRON_TICK_SECRET'] = ([BitConverter]::ToString($bytes3) -replace '-', '').ToLower()
  "CRON_TICK_SECRET=$($vars['CRON_TICK_SECRET'])" | Add-Content -Path $envFile -Encoding ascii
}
$tick = $vars['CRON_TICK_SECRET']
# Mesma chave do relógio do Apps Script (npm run radar:ligar), se existir — senão uma sobrescreveria a outra.
$zz = Join-Path $root 'infra/fichas-leads/zz_token.js'
if (Test-Path $zz) { $m = [regex]::Match((Get-Content $zz -Raw), "UNDERCUT_TICK_ = '([0-9a-f]{64})'"); if ($m.Success) { $tick = $m.Groups[1].Value } }

# 2) Evolution API
Write-Step 'Subindo a Evolution API (a primeira vez baixa as imagens, pode levar alguns minutos)'
docker compose -f (Join-Path $here 'docker-compose.yml') --env-file $envFile up -d
if ($LASTEXITCODE -ne 0) { throw 'docker compose falhou — veja a mensagem acima.' }
$ok = $false
for ($i = 0; $i -lt 60; $i++) {
  try { Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:18080/' -TimeoutSec 3 -ErrorAction Stop | Out-Null; $ok = $true; break } catch { Start-Sleep -Seconds 3 }
}
if (-not $ok) { throw 'A Evolution API não respondeu em 3 min. Rode: docker compose -f infra\evolution-local\docker-compose.yml logs evolution' }
Write-Host 'Evolution API no ar em http://127.0.0.1:18080' -ForegroundColor Green

# 3) Túnel
Write-Step 'Abrindo o túnel para a internet (cloudflared)'
Get-Process cloudflared -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
if (Test-Path $log) { Remove-Item $log -Force }
$tunnel = Start-Process -FilePath 'cloudflared' -ArgumentList @('tunnel', '--no-autoupdate', '--url', 'http://127.0.0.1:18080', '--logfile', $log) -PassThru -WindowStyle Hidden
$url = $null
for ($i = 0; $i -lt 40 -and -not $url; $i++) {
  Start-Sleep -Seconds 2
  if (Test-Path $log) { $m = Select-String -Path $log -Pattern 'https://[a-z0-9-]+\.trycloudflare\.com' | Select-Object -First 1; if ($m) { $url = $m.Matches[0].Value } }
}
if (-not $url) { throw 'O túnel não informou o endereço. Veja infra\evolution-local\tunel.log' }
Write-Host "Túnel: $url" -ForegroundColor Green

# 4) Vercel (Production) + redeploy
Write-Step 'Configurando a Vercel (Production)'
foreach ($name in 'EVOLUTION_API_URL', 'EVOLUTION_API_KEY', 'CRON_TICK_SECRET') {
  npx vercel env rm $name production --yes *> $null
}
$url | npx vercel env add EVOLUTION_API_URL production *> $null
if ($LASTEXITCODE -ne 0) { throw 'Não consegui gravar EVOLUTION_API_URL na Vercel (rode "npx vercel login" e tente de novo).' }
$apiKey | npx vercel env add EVOLUTION_API_KEY production *> $null
if ($LASTEXITCODE -ne 0) { throw 'Não consegui gravar EVOLUTION_API_KEY na Vercel.' }
$tick | npx vercel env add CRON_TICK_SECRET production *> $null
if ($LASTEXITCODE -ne 0) { throw 'Não consegui gravar CRON_TICK_SECRET na Vercel.' }
Write-Host 'Variáveis gravadas (valores não exibidos).' -ForegroundColor Green

Write-Step 'Redeploy de produção (cerca de 1 min)'
npx vercel redeploy https://undercuthub.vercel.app --target production
if ($LASTEXITCODE -ne 0) { throw 'O redeploy falhou — veja a mensagem acima.' }

Write-Host "`nPRONTO. Abra https://undercuthub.vercel.app -> Relatórios -> Conexões -> Gerar QR code." -ForegroundColor Green
Write-Host 'Deixe esta janela aberta enquanto usa o WhatsApp. Ctrl+C encerra o túnel.' -ForegroundColor Yellow

# 5) Relógio: 1 chamada por minuto (relatórios agendados e uma ficha do Radar quando for a hora).
Write-Step 'Relógio ligado (a cada 1 min)'
$headers = @{ Authorization = "Bearer $tick" }
while (-not $tunnel.HasExited) {
  try {
    $r = Invoke-RestMethod -Uri 'https://undercuthub.vercel.app/api/cron/whatsapp' -Headers $headers -Method Post -TimeoutSec 70
    $fichas = 0; $nota = ''
    if ($r.leads) { foreach ($p in $r.leads.PSObject.Properties) { $fichas += [int]$p.Value.sent; if ($p.Value.note) { $nota = $p.Value.note } } }
    $rel = 0; if ($r.results) { foreach ($p in $r.results.PSObject.Properties) { $rel += [int]$p.Value.sent } }
    Write-Host ("[{0:HH:mm}] relatórios enviados: {1} · fichas: {2} {3}" -f (Get-Date), $rel, $fichas, $nota)
  } catch {
    Write-Host ("[{0:HH:mm}] relógio: sem resposta do Undercut ({1})" -f (Get-Date), $_.Exception.Message) -ForegroundColor Yellow
  }
  Start-Sleep -Seconds 60
}
