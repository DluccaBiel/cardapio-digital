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
  # Arquivo aberto por outro programa: tenta de novo por alguns segundos e nunca derruba o vigia.
  for ($k = 0; $k -lt 5; $k++) { try { Add-Content -Path $vlog -Value $line -Encoding utf8 -ErrorAction Stop; break } catch { Start-Sleep -Milliseconds 700 } }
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
function Set-Beat([string]$step = '') { try { Set-Content -Path $beat -Value ('{0} {1}' -f (Get-Date).ToString('o'), $step) -Encoding utf8 } catch { } }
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
    # Sem resposta no prazo: encerra o processo E os filhos (npx → node → vercel.exe), senão ficam presos para sempre.
    if (-not $p.WaitForExit($sec * 1000)) { try { & taskkill.exe /PID $p.Id /T /F *> $null } catch { }; try { $p.Kill() } catch { }; return @{ code = -1; out = '' } }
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

function Test-Docker { return ((Invoke-Timed 'docker' "info --format {{.ServerVersion}}" 90).code -eq 0) }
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
function Test-Evolution { $r = Invoke-Http 'GET' 'http://127.0.0.1:18080/' 25 $null; return ($r -and $r.code -ge 200 -and $r.code -lt 500) }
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
# Testa o túnel resolvendo o nome no DNS da Cloudflare (1.1.1.1): o Windows guarda por minutos o "não existe"
# de um endereço recém-criado e o teste local falhava mesmo com o túnel no ar.
function Test-Tunnel($u) {
  if (-not $u -or -not (Get-Process cloudflared -ErrorAction SilentlyContinue)) { return $false }
  $h = ([Uri]$u).Host
  $ip = $null
  try { $ip = (Resolve-DnsName -Name $h -Server 1.1.1.1 -DnsOnly -Type A -QuickTimeout -ErrorAction Stop | Where-Object { $_.IPAddress } | Select-Object -First 1).IPAddress } catch { }
  $resolve = if ($ip) { "--resolve ${h}:443:$ip " } else { '' }
  $r = Invoke-Timed 'curl.exe' "-s -o NUL -w %{http_code} --max-time 25 $resolve$u/" 30
  $code = 0
  [void][int]::TryParse(([string]$r.out).Trim(), [ref]$code)
  return ($code -ge 200 -and $code -lt 500)
}
function Start-Tunnel {
  Get-Process cloudflared -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
  Start-Sleep -Seconds 1
  if (Test-Path $tlog) { Remove-Item $tlog -Force -ErrorAction SilentlyContinue }
  # HTTP/2 em vez de QUIC: nesta rede as conexões QUIC do túnel caíam ("no recent network activity", 15–16/12/2026).
  # conhost --headless: sem janela/aba e em console próprio (o túnel continua no ar se o vigia for trocado).
  $cf = (Get-Command cloudflared -ErrorAction SilentlyContinue).Source
  if (-not $cf) { Write-Log 'cloudflared não encontrado.'; return $null }
  Start-Process -FilePath 'conhost.exe' -ArgumentList "--headless `"$cf`" tunnel --no-autoupdate --protocol http2 --url http://127.0.0.1:18080 --logfile `"$tlog`"" -WindowStyle Hidden | Out-Null
  # Prazo total de ~3 min (antes podia passar de 2 h testando um túnel que não respondia).
  $limit = (Get-Date).AddMinutes(3)
  while ((Get-Date) -lt $limit) {
    Start-Sleep -Seconds 3
    Set-Beat 'abrindo túnel'
    $u = Get-TunnelUrl
    if ($u -and (Test-Tunnel $u)) { Write-Log "Túnel novo no ar: $u"; return $u }
  }
  Write-Log 'O túnel não abriu em 3 min (veja tunel.log); tento de novo na próxima volta.'
  return $null
}
# A Cloudflare apagou o túnel (não volta sozinho): as últimas linhas do tunel.log dizem "Tunnel not found".
function Test-TunnelDead {
  try { $t = Get-Content $tlog -Tail 6 -ErrorAction Stop; return [bool]($t -match 'Tunnel not found') } catch { return $false }
}
function Publish-Url($u) {
  Set-Beat 'gravando na Vercel'
  Write-Log 'Gravando o endereço novo na Vercel e fazendo o redeploy de produção…'
  # 21/12/2026: o "vercel redeploy" ficou preso 9 h sem resposta e travou o vigia. Agora todo comando da Vercel tem prazo.
  $null = Invoke-Timed 'cmd.exe' '/d /c npx vercel env rm EVOLUTION_API_URL production --yes' 120
  Set-Beat 'gravando na Vercel'
  $r = Invoke-Timed 'cmd.exe' "/d /c echo $u| npx vercel env add EVOLUTION_API_URL production" 120
  if ($r.code -ne 0) { Write-Log 'Não consegui gravar na Vercel (login da Vercel? sem resposta em 2 min?). Tento de novo na próxima volta.'; return }
  Set-Beat 'redeploy'
  $r = Invoke-Timed 'cmd.exe' '/d /c npx vercel redeploy https://undercuthub.vercel.app --target production' 420
  if ($r.code -ne 0) { Write-Log ('O redeploy falhou ou passou de 7 min (código {0}). Tento de novo na próxima volta.' -f $r.code); return }
  Set-Content -Path $pushed -Value $u -Encoding ascii
  Write-Log 'Undercut apontando para o túnel novo.'
}

# Botão "Ativar WhatsApp" no Undercut: religa o que estiver fora, na hora.
function Invoke-Activation {
  Write-Log 'Pedido "Ativar WhatsApp" do Undercut: conferindo tudo agora.'
  if (-not ((Test-Evolution) -or ((Start-DockerDesktop) -and (Start-Evolution)))) { Write-Log 'Ativação: Docker/Evolution não subiram.'; return }
  $u = Get-TunnelUrl
  $last = if (Test-Path $pushed) { (Get-Content $pushed -Raw).Trim() } else { '' }
  # Duas falhas seguidas antes de trocar: trocar o túnel muda o endereço e obriga outro redeploy.
  $alive = (Test-Tunnel $u) -or ((Start-Sleep -Seconds 8) -or (Test-Tunnel $u))
  if (-not $alive -and ((Get-Date) - $script:lastTunnel).TotalMinutes -lt 5) {
    Write-Log 'Ativação: túnel sem resposta, mas um novo foi aberto há menos de 5 min; esperando ele ativar.'
    return
  }
  if (-not $alive) {
    Write-Log 'Ativação: túnel sem resposta, abrindo outro.'
    $script:lastTunnel = Get-Date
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
  Set-Beat 'relógio'
  $r = Invoke-Http 'POST' 'https://undercuthub.vercel.app/api/cron/whatsapp' 80 $tick
  if (-not $r -or $r.code -ne 200) { return $null }
  $m = [regex]::Match($r.body, '"activateRequestedAt"\s*:\s*"([^"]+)"')
  if ($m.Success) { return $m.Groups[1].Value } else { return $null }
}
$script:handled = if (Test-Path $activationFile) { (Get-Content $activationFile -Raw).Trim() } else { '' }

Write-Log 'Vigia ligado.'
$fails = 0
# Túnel já aberto (vigia trocado): conta a partir de quando ele nasceu.
$cfp = Get-Process cloudflared -ErrorAction SilentlyContinue | Sort-Object StartTime -Descending | Select-Object -First 1
$script:lastTunnel = if ($cfp) { $cfp.StartTime } else { [DateTime]::MinValue }
$lastTick = [DateTime]::MinValue
$lastBeat = Get-Date
while ($true) {
  Set-Beat 'volta'
  try {
    # Evolution respondendo = Docker ligado (o "docker info" leva até 30 s aqui e às vezes falha à toa).
    if ((Test-Evolution) -or ((Start-DockerDesktop) -and (Start-Evolution))) {
      Set-Beat 'túnel'
      Repair-EvolutionSession
      $u = Get-TunnelUrl
      if (Test-Tunnel $u) { $fails = 0 } else { $fails++ }
      # 23/12/2026: a rede oscila e o cloudflared se reconecta sozinho em 1–2 min. Trocar o túnel nessa hora obriga
      # outro redeploy e deixa o WhatsApp fora por mais tempo. Só troca com 4 voltas seguidas sem resposta (~3 min)
      # ou quando a Cloudflare diz que o túnel não existe mais ("Tunnel not found", ex.: depois do PC dormir).
      if ($fails -gt 0 -and (Test-TunnelDead)) { $fails = [Math]::Max($fails, 4) }
      # Túnel novo só a cada 5 min no máximo: pedir vários seguidos faz a Cloudflare não ativar os endereços.
      if ((-not $u -or -not (Get-Process cloudflared -ErrorAction SilentlyContinue) -or $fails -ge 4) -and ((Get-Date) - $script:lastTunnel).TotalMinutes -ge 5) {
        Write-Log 'Túnel fora do ar: abrindo outro.'
        $script:lastTunnel = Get-Date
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
