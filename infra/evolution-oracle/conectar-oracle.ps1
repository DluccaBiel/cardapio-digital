# Leva o WhatsApp do Undercut para a VM da Oracle (24 h, sem o seu PC) e aponta a Vercel para ela.
#
# Uso (na pasta do projeto), depois de criar a VM (ver LEIA-ME.md):
#   powershell -ExecutionPolicy Bypass -File infra\evolution-oracle\conectar-oracle.ps1 -Ip 123.45.67.89 -Chave "$env:USERPROFILE\Downloads\ssh-key-AAAA.key"
#
# O que faz: copia as chaves (sem exibir) e os arquivos para a VM, instala Docker + Evolution + HTTPS (Caddy),
# grava EVOLUTION_API_URL/EVOLUTION_API_KEY na Vercel (Production) e faz o redeploy. Depois: Relatórios -> Conexões -> Gerar QR code.
param(
  [string]$Ip,
  [string]$Chave,
  [string]$Usuario = 'ubuntu'
)
$ErrorActionPreference = 'Continue'
function Write-Step($t) { Write-Host "`n==> $t" -ForegroundColor Cyan }
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$root = Resolve-Path (Join-Path $here '..\..')
Set-Location $root

if (-not $Ip -or $Ip -eq 'SEU_IP') { $Ip = (Read-Host 'IP público da VM (Oracle -> Instances -> Public IP address)').Trim() }
if (-not $Chave -or -not (Test-Path $Chave)) {
  $found = Get-ChildItem (Join-Path $env:USERPROFILE 'Downloads') -File -Filter 'ssh-key*.key' -ErrorAction SilentlyContinue | Where-Object { $_.Name -notmatch '\.pub$' } | Sort-Object LastWriteTime -Descending | Select-Object -First 1
  if ($found) { $Chave = $found.FullName; Write-Host "Usando a chave $($found.Name) de Downloads." }
  else { throw 'Não achei a chave privada (ssh-key-....key) em Downloads. Na Oracle, ao criar a VM, clique em "Save private key".' }
}
if ($Ip -notmatch '^\d{1,3}(\.\d{1,3}){3}$') { throw 'Informe o IP público da VM (ex.: 123.45.67.89).' }
if (-not (Test-Path $Chave)) { throw "Não achei a chave SSH em $Chave." }
$domain = ($Ip -replace '\.', '-') + '.sslip.io'

# 1) Chave SSH com permissão restrita (o ssh do Windows recusa chave "aberta")
Write-Step 'Preparando a chave SSH'
$sshDir = Join-Path $env:USERPROFILE '.ssh'
New-Item -ItemType Directory -Force $sshDir | Out-Null
$key = Join-Path $sshDir 'oracle-undercut.key'
Copy-Item $Chave $key -Force
icacls $key /inheritance:r /grant:r "$($env:USERNAME):(R)" *> $null
$ssh = @('-i', $key, '-o', 'StrictHostKeyChecking=accept-new', '-o', 'ConnectTimeout=20')

# 2) .env da VM: reaproveita a chave da Evolution do PC (a Vercel já conhece) e cria senha nova do banco
Write-Step 'Gerando as chaves (não serão exibidas)'
$vars = @{}
$localEnv = Join-Path $root 'infra\evolution-local\.env'
if (Test-Path $localEnv) { Get-Content $localEnv | ForEach-Object { if ($_ -match '^([A-Z_]+)=(.+)$') { $vars[$matches[1]] = $matches[2] } } }
function New-Hex($n) { $b = New-Object byte[] $n; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); ([BitConverter]::ToString($b) -replace '-', '').ToLower() }
$apiKey = if ($vars['EVOLUTION_API_KEY']) { $vars['EVOLUTION_API_KEY'] } else { New-Hex 32 }
$tmp = Join-Path $env:TEMP ("uc-oracle-" + (New-Hex 6) + '.env')
Set-Content -Path $tmp -Encoding ascii -Value @("DOMAIN=$domain", "EVOLUTION_API_KEY=$apiKey", "POSTGRES_PASSWORD=$(New-Hex 24)")

try {
  # 3) Copia e instala
  Write-Step "Copiando para a VM $Ip"
  ssh @ssh "$Usuario@$Ip" 'mkdir -p ~/undercut-evolution'
  if ($LASTEXITCODE -ne 0) { throw 'Não consegui entrar na VM por SSH. Confira o IP, a chave e se a VM está "Running".' }
  # Se a VM já tem .env (instalação anterior), mantém a senha do banco de lá.
  ssh @ssh "$Usuario@$Ip" 'test -f ~/undercut-evolution/.env' *> $null
  $hasEnv = ($LASTEXITCODE -eq 0)
  $files = @((Join-Path $here 'docker-compose.yml'), (Join-Path $here 'Caddyfile'), (Join-Path $here 'instalar.sh'))
  scp @ssh @files "$($Usuario)@$($Ip):~/undercut-evolution/"
  if ($LASTEXITCODE -ne 0) { throw 'Falha ao copiar os arquivos.' }
  if (-not $hasEnv) {
    scp @ssh $tmp "$($Usuario)@$($Ip):~/undercut-evolution/.env"
    if ($LASTEXITCODE -ne 0) { throw 'Falha ao copiar o .env.' }
  }
  Write-Step 'Instalando na VM (Docker + WhatsApp + HTTPS) — pode levar uns 5 minutos'
  ssh @ssh "$Usuario@$Ip" "sed -i 's/\r$//' ~/undercut-evolution/instalar.sh && bash ~/undercut-evolution/instalar.sh"
  if ($LASTEXITCODE -ne 0) { throw 'A instalação não terminou. Veja a mensagem acima (normalmente falta liberar 80/443 na Security List da Oracle).' }
  if ($hasEnv) { $apiKey = (ssh @ssh "$Usuario@$Ip" "grep '^EVOLUTION_API_KEY=' ~/undercut-evolution/.env | cut -d= -f2").Trim() }
} finally {
  Remove-Item $tmp -Force -ErrorAction SilentlyContinue
}

# 4) Vercel
Write-Step 'Apontando o Undercut (Vercel Production) para a VM'
foreach ($name in 'EVOLUTION_API_URL', 'EVOLUTION_API_KEY') { npx vercel env rm $name production --yes *> $null }
"https://$domain" | npx vercel env add EVOLUTION_API_URL production *> $null
if ($LASTEXITCODE -ne 0) { throw 'Não consegui gravar EVOLUTION_API_URL na Vercel (rode "npx vercel login" e tente de novo).' }
$apiKey | npx vercel env add EVOLUTION_API_KEY production *> $null
if ($LASTEXITCODE -ne 0) { throw 'Não consegui gravar EVOLUTION_API_KEY na Vercel.' }
$apiKey = $null

Write-Step 'Redeploy de produção (cerca de 1 min)'
npx vercel redeploy https://undercuthub.vercel.app --target production
if ($LASTEXITCODE -ne 0) { throw 'O redeploy falhou — veja a mensagem acima.' }

Write-Host "`nPRONTO. O WhatsApp agora roda na Oracle: https://$domain" -ForegroundColor Green
Write-Host 'Abra https://undercuthub.vercel.app -> Relatórios -> Conexões -> Gerar QR code e leia com o celular (uma vez).'
Write-Host 'Não rode mais o iniciar-whatsapp.ps1 do PC: ele aponta a Vercel de volta para o túnel do PC.' -ForegroundColor Yellow
