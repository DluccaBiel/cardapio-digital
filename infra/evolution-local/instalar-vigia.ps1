# Cria (ou atualiza) a tarefa "Undercut WhatsApp" do SEU usuário no Windows: ao entrar no Windows, roda
# manter-whatsapp.ps1 escondido e, se ele parar, o Windows religa (a cada 1 min, até 999 vezes).
# Não precisa de administrador. Para remover: Unregister-ScheduledTask -TaskName 'Undercut WhatsApp' -Confirm:$false
$ErrorActionPreference = 'Stop'
$script = Join-Path (Split-Path -Parent $MyInvocation.MyCommand.Path) 'manter-whatsapp.ps1'
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$script`""
$trigger = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartInterval (New-TimeSpan -Minutes 1) -RestartCount 999 -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName 'Undercut WhatsApp' -Action $action -Trigger $trigger -Settings $settings -Description 'Mantém o WhatsApp do Undercut (Docker + Evolution + túnel) sempre no ar.' -Force | Out-Null
Start-ScheduledTask -TaskName 'Undercut WhatsApp'
Write-Host 'Tarefa "Undercut WhatsApp" criada e ligada. Registro: infra\evolution-local\vigia.log'
