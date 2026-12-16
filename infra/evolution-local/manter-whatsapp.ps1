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
#   5. Botão "Ativar WhatsApp"   -> a resposta do relógio traz activateRequestedAt: religa na hora (túnel novo se
#                                   preciso, redeploy se o endereço mudou, senão reinicia a Evolution — sem QR)
#
# Nunca trava: toda chamada de rede tem prazo rígido (HttpClient + Wait) e todo comando do Docker roda com
# limite de tempo. Sinal de vida em vigia.beat; uma cópia nova (a tarefa abre uma a cada 5 min) encerra o
# vigia anterior se ele ficar 12 min sem sinal e assume no lugar.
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

$beat = Join-Path $here 'vigia.beat'
$activationFile = Join-Path $here 'ativacao.txt' # último pedido "Ativar WhatsApp" atendido (só data/hora)

# Uma cópia só — mas um vigia travado (sem sinal de vida há 12 min) é substituído por esta cópia.
$mutex = New-Object System.Threading.Mutex($false, 'Global\UndercutWhatsAppVigia')
$owned = $false
try { $owned = $mutex.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $owned = $true }
if (-not $owned) {
  # Versão antiga não grava vigia.beat: usa o registro (aviso de hora em hora) com 60 min de folga.
  $age = if (Test-Path $beat) { ((Get-Date) - (Get-Item $beat).LastWriteTime).TotalMinutes }
         elseif (Test-Path $vlog) { ((Get-Date) - (Get-Item $vlog).LastWriteTime).TotalMinutes - 60 }
         else { 999 }
  if ($age -lt 12) { exit 0 }
  Write-Log 'Vigia anterior travado (sem sinal de vida): encerrando e assumindo no lugar.'
  Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -match 'manter-whatsapp\.ps1' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  try { $owned = $mutex.WaitOne(20000) } catch [System.Threading.AbandonedMutexException] { $owned = $true }
  if (-not $owned) { Write-Log 'Não consegui assumir o lugar do vigia anterior.'; exit 1 }
}
function Set-Beat { try { Set-Content -Path $beat -Value ((Get-Date).ToString('o')) -Encoding ascii } catch { } }
Set-Beat

# HTTP com prazo rígido: Invoke-WebRequest do PowerShell 5 pode ficar preso para sempre (travou em 15/12/2026,
# ao testar um túnel recém-criado). Task.Wait(ms) devolve o controle mesmo se a rede não responder.
Add-Type -AssemblyName System.Net.Http
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
$script:http = New-Object System.Net.Http.HttpClient
$script:http.Timeout = [TimeSpan]::FromSeconds(100)
function Invoke-Http([string]$method, [string]$url, [int]$sec, [string]$bearer) {
  try {
    $req = New-Object System.Net.Http.HttpRequestMessage((New-Object System.Net.Http.HttpMethod($method)), $url)
    if ($bearer) { $req.Headers.Authorization = New-Object System.Net.Http.Headers.AuthenticationHeaderValue('Bearer', $bearer) }
    $t = $script:http.SendAsync($req)
    if (-not $t.Wait($sec * 1000)) { return $null }
    $res = $t.Result
    $b = $res.Content.ReadAsStringAsync()
    $body = if ($b.Wait(15000)) { $b.Result } else { '' }
    return @{ code = [int]$res.StatusCode; body = $body }
  } catch { return $null }
}

# Comando externo com limite de tempo (docker preso não trava o vigia).
function Invoke-Timed([string]$exe, [string]$argline, [int]$sec) {
  $out = [IO.Path]::GetTempFileName(); $err = [IO.Path]::GetTempFileName()
  try {
    $p = Start-Process -FilePath $exe -ArgumentList $argline -NoNewWindow -PassThru -RedirectStandardOutput $out -RedirectStandardError $err
    $null = $p.Handle
    if (-not $p.WaitForExit($sec * 1000)) { try { $p.Kill() } catch { }; return @{ code = -1; out = '' } }
    $p.WaitForExit()
    return @{ code = $p.ExitCode; out = ((Get-Content $out -Raw) + (Get-Content $err -Raw)) }
  } catch { return @{ code = -2; out = '' } } finally { Remove-Item $out, $err -Force -ErrorAction SilentlyContinue }
}
$composeArgs = "compose -f `"$compose`" --env-file `"$envFile`""

if (-not (Test-Path $envFile)) { Write-Log 'Falta infra\evolution-local\.env — rode iniciar-whatsapp.ps1 uma vez.'; exit 1 }
$vars = @{}
Get-Content $envFile | ForEach-Object { if ($_ -match '^([A-Z_]+)=(.+)$') { $vars[$matches[1]] = $matches[2] } }
$tick = $vars['CRON_TICK_SECRET']
$zz = Join-Path $root 'infra/fichas-leads/zz_token.js'
if (Test-Path $zz) { $m = [regex]::Match((Get-Content $zz -Raw), "UNDERCUT_TICK_ = '([0-9a-f]{64})'"); if ($m.Success) { $tick = $m.Groups[1].Value } }

function Test-Docker { return ((Invoke-Timed 'docker' "info --format {{.ServerVersion}}" 30).code -eq 0) }
function Start-DockerDesktop {
  if (Test-Docker) { return $true }
  # O instalador novo do Docker Desktop vai para a pasta do usuário; o antigo, para Program Files.
  $exe = @(
    (Join-Path $env:LOCALAPPDATA 'Programs\DockerDesktop\Docker Desktop.exe'),
    (Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe')
  ) | Where-Object { Test-Path $_ } | Select-Object -First 1
  if (-not $exe) { Write-Log 'Não achei o Docker Desktop instalado.'; return $false }
  if (-not (Get-Process 'Docker Desktop' -ErrorAction SilentlyContinue)) { Write-Log 'Docker desligado: abrindo o Docker Desktop.'; Start-Process $exe }
  for ($i = 0; $i -lt 60; $i++) { Start-Sleep -Seconds 5; Set-Beat; if (Test-Docker) { Write-Log 'Docker pronto.'; return $true } }
  Write-Log 'Docker não ficou pronto em 5 min.'
  return $false
}
function Test-Evolution { $r = Invoke-Http 'GET' 'http://127.0.0.1:18080/' 8 $null; return ($r -and $r.code -ge 200 -and $r.code -lt 500) }
function Start-Evolution {
  if (Test-Evolution) { return $true }
  Write-Log 'Evolution parada: subindo (a sessão do número continua salva).'
  $null = Invoke-Timed 'docker' "$composeArgs up -d" 180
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
  $logs = (Invoke-Timed 'docker' "$composeArgs logs --since 2m --no-color evolution" 30).out
  if ($logs -notmatch 'Connection Closed|Timed out fetching a new connection from the connection pool') { return }
  $script:lastRestart = Get-Date
  Write-Log 'Conexão do WhatsApp caída dentro da Evolution: reiniciando (a sessão continua salva, sem QR).'
  Restart-Evolution | Out-Null
}
function Restart-Evolution {
  $null = Invoke-Timed 'docker' "$composeArgs restart evolution" 120
  for ($i = 0; $i -lt 40; $i++) { Start-Sleep -Seconds 3; if (Test-Evolution) { Write-Log 'Evolution reiniciada e no ar.'; return $true } }
  Write-Log 'A Evolution não voltou em 2 min após o reinício.'
  return $false
}
function Get-TunnelUrl {
  if (-not (Test-Path $tlog)) { return $null }
  $m = Select-String -Path $tlog -Pattern 'https://[a-z0-9-]+\.trycloudflare\.com' | Select-Object -First 1
  if ($m) { return $m.Matches[0].Value } else { return $null }
}
function Test-Tunnel($u) {
  if (-not $u -or -not (Get-Process cloudflared -ErrorAction SilentlyContinue)) { return $false }
  $r = Invoke-Http 'GET' "$u/" 12 $null
  return ($r -and $r.code -ge 200 -and $r.code -lt 500)
}
function Start-Tunnel {
  Get-Process cloudflared -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
  Start-Sleep -Seconds 1
  if (Test-Path $tlog) { Remove-Item $tlog -Force -ErrorAction SilentlyContinue }
  Start-Process -FilePath 'cloudflared' -ArgumentList @('tunnel', '--no-autoupdate', '--url', 'http://127.0.0.1:18080', '--logfile', $tlog) -WindowStyle Hidden | Out-Null
  for ($i = 0; $i -lt 45; $i++) {
    Start-Sleep -Seconds 2
    Set-Beat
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

# Botão "Ativar WhatsApp" no Undercut: religa o que estiver fora, na hora.
function Invoke-Activation {
  Write-Log 'Pedido "Ativar WhatsApp" do Undercut: conferindo tudo agora.'
  if (-not ((Start-DockerDesktop) -and (Start-Evolution))) { Write-Log 'Ativação: Docker/Evolution não subiram.'; return }
  $u = Get-TunnelUrl
  $last = if (Test-Path $pushed) { (Get-Content $pushed -Raw).Trim() } else { '' }
  if (-not (Test-Tunnel $u)) {
    Write-Log 'Ativação: túnel sem resposta, abrindo outro.'
    $u = Start-Tunnel
    if ($u -and $u -ne $last) { Publish-Url $u }
  } elseif ($u -ne $last) {
    Publish-Url $u
  } else {
    # Tudo no ar visto daqui, mas o Undercut não conseguiu ligar o número: reinicia a Evolution (sessão salva, sem QR).
    Write-Log 'Ativação: reiniciando a Evolution (a sessão continua salva, sem QR).'
    $script:lastRestart = Get-Date
    Restart-Evolution | Out-Null
  }
  Write-Log 'Ativação: pronto do lado do computador; o Undercut religa o número na próxima conferência.'
}
function Invoke-Tick {
  if (-not $tick) { return $null }
  $r = Invoke-Http 'POST' 'https://undercuthub.vercel.app/api/cron/whatsapp' 80 $tick
  if (-not $r -or $r.code -ne 200) { return $null }
  $m = [regex]::Match($r.body, '"activateRequestedAt"\s*:\s*"([^"]+)"')
  if ($m.Success) { return $m.Groups[1].Value } else { return $null }
}
$script:handled = if (Test-Path $activationFile) { (Get-Content $activationFile -Raw).Trim() } else { '' }

Write-Log 'Vigia ligado.'
$fails = 0
$lastTick = [DateTime]::MinValue
$lastBeat = Get-Date
while ($true) {
  Set-Beat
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
      $asked = Invoke-Tick
      Set-Beat
      if ($asked -and $asked -ne $script:handled) {
        $script:handled = $asked
        Set-Content -Path $activationFile -Value $asked -Encoding ascii
        Invoke-Activation
        Set-Beat
        $null = Invoke-Tick # religa o número já (o Undercut chama a Evolution com a sessão salva)
        $lastTick = Get-Date
      }
    }
  } catch {
    Write-Log ("Erro na volta: {0}" -f $_.Exception.Message)
  }
  Set-Beat
  Start-Sleep -Seconds 30
}
