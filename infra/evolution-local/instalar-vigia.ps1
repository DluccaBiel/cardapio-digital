# Cria (ou atualiza) a tarefa "Undercut WhatsApp" do SEU usuário no Windows: roda manter-whatsapp.ps1 escondido
# ao entrar no Windows E a cada 5 min (se o vigia tiver sido fechado, volta sozinho; se já estiver rodando, a nova
# cópia sai na hora — só uma fica ligada; se o vigia ficou 12 min sem sinal de vida, a nova cópia o encerra e assume).
# MultipleInstances Parallel: com IgnoreNew um vigia travado impedia a cópia nova de abrir (queda de 15/12/2026).
# Não precisa de administrador. Para remover: Unregister-ScheduledTask -TaskName 'Undercut WhatsApp' -Confirm:$false
$ErrorActionPreference = 'Stop'
$script = Join-Path (Split-Path -Parent $MyInvocation.MyCommand.Path) 'manter-whatsapp.ps1'
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$script`""
$logon = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
$every = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 5)
$trigger = @($logon, $every)
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartInterval (New-TimeSpan -Minutes 1) -RestartCount 999 -MultipleInstances Parallel
Register-ScheduledTask -TaskName 'Undercut WhatsApp' -Action $action -Trigger $trigger -Settings $settings -Description 'Mantém o WhatsApp do Undercut (Docker + Evolution + túnel) sempre no ar.' -Force | Out-Null
Start-ScheduledTask -TaskName 'Undercut WhatsApp'
Write-Host 'Tarefa "Undercut WhatsApp" criada e ligada. Registro: infra\evolution-local\vigia.log'
