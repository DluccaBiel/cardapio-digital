# Liga o servidor do WhatsApp (Evolution API) no seu PC para TESTE e conecta o Undercut publicado a ele.
#
#   1. Gera as chaves (uma vez) em infra\evolution-local\.env  — nunca são exibidas nem commitadas
#   2. Sobe a Evolution API + Postgres no Docker
#   3. Abre um túnel gratuito (cloudflared) para a Vercel alcançar o seu PC
#   4. Cadastra EVOLUTION_API_URL e EVOLUTION_API_KEY na Vercel (Production) e faz o redeploy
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
foreach ($name in 'EVOLUTION_API_URL', 'EVOLUTION_API_KEY') {
  npx vercel env rm $name production --yes *> $null
}
$url | npx vercel env add EVOLUTION_API_URL production *> $null
if ($LASTEXITCODE -ne 0) { throw 'Não consegui gravar EVOLUTION_API_URL na Vercel (rode "npx vercel login" e tente de novo).' }
$apiKey | npx vercel env add EVOLUTION_API_KEY production *> $null
if ($LASTEXITCODE -ne 0) { throw 'Não consegui gravar EVOLUTION_API_KEY na Vercel.' }
Write-Host 'Variáveis gravadas (valores não exibidos).' -ForegroundColor Green

Write-Step 'Redeploy de produção (cerca de 1 min)'
npx vercel redeploy https://undercuthub.vercel.app --target production
if ($LASTEXITCODE -ne 0) { throw 'O redeploy falhou — veja a mensagem acima.' }

Write-Host "`nPRONTO. Abra https://undercuthub.vercel.app -> Relatórios -> Conexões -> Gerar QR code." -ForegroundColor Green
Write-Host 'Deixe esta janela aberta enquanto usa o WhatsApp. Ctrl+C encerra o túnel.' -ForegroundColor Yellow
Wait-Process -Id $tunnel.Id
