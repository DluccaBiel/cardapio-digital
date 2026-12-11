# Vigia do WhatsApp no PC: mantém SEMPRE no ar o Docker, a Evolution API (seu número vinculado) e o túnel,
# e mantém o Undercut publicado apontando para o túnel. Roda escondido, sozinho, quando você entra no Windows
# (tarefa "Undercut WhatsApp", criada por instalar-vigia.ps1). Uma volta por minuto:
#
#   1. Docker Desktop desligado  -> abre e espera ficar pronto
#   2. Evolution parada          -> docker compose up -d (a sessão do número fica no volume: NÃO precisa de QR)
#   2b. WhatsApp caído por dentro -> registro com "Connection Closed"/pool esgotado: reinicia a Evolution (sem QR)
#   3. Túnel caído/sem resposta  -> abre outro; o endereço muda, então grava EVOLUTION_API_URL na Vercel e faz
#                                   o redeploy de produção (cerca de 1–2 min). Nada de chave aparece no log.
#   4. Relógio                   -> chama /api/cron/whatsapp (Pix aprovado, relatórios, fichas do Radar)
#
# Registro: infra\evolution-local\vigia.log (só eventos; nunca chaves).
# Precisa de: Docker Desktop, cloudflared e o login da Vercel nesta máquina (npx vercel login), e o .env
# gerado uma vez pelo iniciar-whatsapp.ps1.

$ErrorActionPreference = 'Continue'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$root = (Resolve-Path (Join-Path $here '..\..')).Path
Set-Location $root
$envFile = Join-Path $here '.env'
$tlog = Join-Path $here 'tunel.log'
$vlog = Join-Path $here 'vigia.log'
$pushed = Join-Path $here 'tunel-url.txt' # último endereço gravado na Vercel (não é segredo)
$compose = Join-Path $here 'docker-compose.yml'

function Write-Log($t) {
  $line = '[{0:dd/MM HH:mm:ss}] {1}' -f (Get-Date), $t
  Add-Content -Path $vlog -Value $line -Encoding utf8
  if ((Get-Item $vlog -ErrorAction SilentlyContinue).Length -gt 1MB) { Get-Content $vlog -Tail 2000 | Set-Content $vlog -Encoding utf8 }
}

# Uma cópia só.
$mutex = New-Object System.Threading.Mutex($false, 'Global\UndercutWhatsAppVigia')
if (-not $mutex.WaitOne(0)) { exit 0 }

if (-not (Test-Path $envFile)) { Write-Log 'Falta infra\evolution-local\.env — rode iniciar-whatsapp.ps1 uma vez.'; exit 1 }
$vars = @{}
Get-Content $envFile | ForEach-Object { if ($_ -match '^([A-Z_]+)=(.+)$') { $vars[$matches[1]] = $matches[2] } }
$tick = $vars['CRON_TICK_SECRET']
$zz = Join-Path $root 'infra/fichas-leads/zz_token.js'
if (Test-Path $zz) { $m = [regex]::Match((Get-Content $zz -Raw), "UNDERCUT_TICK_ = '([0-9a-f]{64})'"); if ($m.Success) { $tick = $m.Groups[1].Value } }

function Test-Docker { docker info --format '{{.ServerVersion}}' *> $null; return ($LASTEXITCODE -eq 0) }
function Start-DockerDesktop {
  if (Test-Docker) { return $true }
  # O instalador novo do Docker Desktop vai para a pasta do usuário; o antigo, para Program Files.
  $exe = @(
    (Join-Path $env:LOCALAPPDATA 'Programs\DockerDesktop\Docker Desktop.exe'),
    (Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe')
  ) | Where-Object { Test-Path $_ } | Select-Object -First 1
  if (-not $exe) { Write-Log 'Não achei o Docker Desktop instalado.'; return $false }
  if (-not (Get-Process 'Docker Desktop' -ErrorAction SilentlyContinue)) { Write-Log 'Docker desligado: abrindo o Docker Desktop.'; Start-Process $exe }
  for ($i = 0; $i -lt 60; $i++) { Start-Sleep -Seconds 5; if (Test-Docker) { Write-Log 'Docker pronto.'; return $true } }
  Write-Log 'Docker não ficou pronto em 5 min.'
  return $false
}
function Test-Evolution { try { Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:18080/' -TimeoutSec 5 -ErrorAction Stop | Out-Null; return $true } catch { return $false } }
function Start-Evolution {
  if (Test-Evolution) { return $true }
  Write-Log 'Evolution parada: subindo (a sessão do número continua salva).'
  docker compose -f $compose --env-file $envFile up -d *> $null
  for ($i = 0; $i -lt 40; $i++) { Start-Sleep -Seconds 3; if (Test-Evolution) { Write-Log 'Evolution no ar.'; return $true } }
  Write-Log 'Evolution não respondeu em 2 min.'
  return $false
}
# A Evolution pode continuar respondendo na porta com a conexão do WhatsApp morta por dentro
# ("Connection Closed" do Baileys) ou com o banco interno travado (pool do Prisma esgotado):
# aí nada é enviado. O registro do contêiner mostra isso; nesse caso reinicia só a Evolution
# (a sessão fica no volume, volta sem QR). No máx. 1 reinício a cada 10 min.
$script:lastRestart = [DateTime]::MinValue
function Repair-EvolutionSession {
  if (((Get-Date) - $script:lastRestart).TotalMinutes -lt 10) { return }
  $logs = docker compose -f $compose --env-file $envFile logs --since 2m --no-color evolution 2>&1 | Out-String
  if ($logs -notmatch 'Connection Closed|Timed out fetching a new connection from the connection pool') { return }
  $script:lastRestart = Get-Date
  Write-Log 'Conexão do WhatsApp caída dentro da Evolution: reiniciando (a sessão continua salva, sem QR).'
  docker compose -f $compose --env-file $envFile restart evolution *> $null
  for ($i = 0; $i -lt 40; $i++) { Start-Sleep -Seconds 3; if (Test-Evolution) { Write-Log 'Evolution reiniciada e no ar.'; return } }
  Write-Log 'A Evolution não voltou em 2 min após o reinício.'
}
function Get-TunnelUrl {
  if (-not (Test-Path $tlog)) { return $null }
  $m = Select-String -Path $tlog -Pattern 'https://[a-z0-9-]+\.trycloudflare\.com' | Select-Object -First 1
  if ($m) { return $m.Matches[0].Value } else { return $null }
}
function Test-Tunnel($u) {
  if (-not $u -or -not (Get-Process cloudflared -ErrorAction SilentlyContinue)) { return $false }
  try { Invoke-WebRequest -UseBasicParsing -Uri "$u/" -TimeoutSec 10 -ErrorAction Stop | Out-Null; return $true } catch { return $false }
}
function Start-Tunnel {
  Get-Process cloudflared -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
  Start-Sleep -Seconds 1
  if (Test-Path $tlog) { Remove-Item $tlog -Force -ErrorAction SilentlyContinue }
  Start-Process -FilePath 'cloudflared' -ArgumentList @('tunnel', '--no-autoupdate', '--url', 'http://127.0.0.1:18080', '--logfile', $tlog) -WindowStyle Hidden | Out-Null
  for ($i = 0; $i -lt 45; $i++) {
    Start-Sleep -Seconds 2
    $u = Get-TunnelUrl
    if ($u) { for ($j = 0; $j -lt 15; $j++) { if (Test-Tunnel $u) { Write-Log "Túnel novo no ar: $u"; return $u }; Start-Sleep -Seconds 2 } }
  }
  Write-Log 'O túnel não abriu (veja tunel.log).'
  return $null
}
function Publish-Url($u) {
  Write-Log 'Gravando o endereço novo na Vercel e fazendo o redeploy de produção…'
  npx vercel env rm EVOLUTION_API_URL production --yes *> $null
  $u | npx vercel env add EVOLUTION_API_URL production *> $null
  if ($LASTEXITCODE -ne 0) { Write-Log 'Não consegui gravar na Vercel (login da Vercel?). Tento de novo na próxima volta.'; return }
  npx vercel redeploy https://undercuthub.vercel.app --target production *> $null
  if ($LASTEXITCODE -ne 0) { Write-Log 'O redeploy falhou. Tento de novo na próxima volta.'; return }
  Set-Content -Path $pushed -Value $u -Encoding ascii
  Write-Log 'Undercut apontando para o túnel novo.'
}

Write-Log 'Vigia ligado.'
$fails = 0
$lastTick = [DateTime]::MinValue
$lastBeat = Get-Date
while ($true) {
  try {
    if ((Start-DockerDesktop) -and (Start-Evolution)) {
      Repair-EvolutionSession
      $u = Get-TunnelUrl
      if (Test-Tunnel $u) { $fails = 0 } else { $fails++ }
      # 2 voltas seguidas sem resposta (ou túnel inexistente) = abre outro.
      if (-not $u -or -not (Get-Process cloudflared -ErrorAction SilentlyContinue) -or $fails -ge 2) {
        Write-Log 'Túnel fora do ar: abrindo outro.'
        $u = Start-Tunnel
        $fails = 0
      }
      $last = if (Test-Path $pushed) { (Get-Content $pushed -Raw).Trim() } else { '' }
      if ($u -and $u -ne $last) { Publish-Url $u }
    }
    if (((Get-Date) - $lastBeat).TotalMinutes -ge 60) { $lastBeat = Get-Date; Write-Log 'Tudo no ar (aviso de hora em hora).' }
    if ($tick -and ((Get-Date) - $lastTick).TotalSeconds -ge 55) {
      $lastTick = Get-Date
      try { Invoke-RestMethod -Uri 'https://undercuthub.vercel.app/api/cron/whatsapp' -Headers @{ Authorization = "Bearer $tick" } -Method Post -TimeoutSec 70 | Out-Null } catch { }
    }
  } catch {
    Write-Log ("Erro na volta: {0}" -f $_.Exception.Message)
  }
  Start-Sleep -Seconds 60
}
