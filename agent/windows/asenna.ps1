# Testipenkki – lämpötila-agentin asennus (Windows)
# Käyttö PowerShellissä tässä kansiossa:
#   powershell -ExecutionPolicy Bypass -File .\asenna.ps1           (asennus)
#   powershell -ExecutionPolicy Bypass -File .\asenna.ps1 -Poista   (poisto)
param([switch]$Poista)
$ErrorActionPreference = 'Stop'
$taskName = 'Testipenkki lampotila-agentti'
$agent = Join-Path $PSScriptRoot 'lampotila-agentti.ps1'
$cfgPath = Join-Path $PSScriptRoot 'agentti-asetukset.json'

if ($Poista) {
  Stop-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
  Write-Host 'Agentti poistettu käynnistyksestä.' -ForegroundColor Green
  exit 0
}

Get-ChildItem $PSScriptRoot -Filter *.ps1 | Unblock-File

# Supabase-osoite ja julkinen avain luetaan repon config.js:stä
$configJs = Join-Path $PSScriptRoot '..\..\config.js'
$url = ''; $key = ''
if (Test-Path $configJs) {
  $js = Get-Content -Raw -Encoding UTF8 $configJs
  $url = ([regex]::Match($js, 'SUPABASE_URL:\s*"([^"]+)"')).Groups[1].Value
  $key = ([regex]::Match($js, 'SUPABASE_KEY:\s*"([^"]+)"')).Groups[1].Value
}
if (-not $url) { $url = Read-Host 'Supabase URL (https://xxxx.supabase.co)' }
if (-not $key) { $key = Read-Host 'Supabase publishable key' }

Write-Host ''
Write-Host 'Liitä laiteavain (Testipenkki > Lämpötilat > + Lisää tietokone):' -ForegroundColor Cyan
$deviceKey = (Read-Host 'Laiteavain').Trim()
if ($deviceKey -notmatch '^tbk_[0-9a-f]{48}$') { Write-Host 'Avain näyttää väärältä (pitää alkaa tbk_).' -ForegroundColor Red; exit 1 }

[ordered]@{
  supabaseUrl = $url; supabaseKey = $key; deviceKey = $deviceKey
  lhmUrl = 'http://localhost:8085/data.json'; intervalSeconds = 5
} | ConvertTo-Json | Set-Content -Path $cfgPath -Encoding UTF8
# Asetustiedosto vain nykyiselle käyttäjälle
icacls $cfgPath /inheritance:r /grant:r "$($env:USERDOMAIN)\$($env:USERNAME):(R,W)" | Out-Null

Write-Host ''
Write-Host 'Testataan yhteyttä…'
& powershell -NoProfile -ExecutionPolicy Bypass -File $agent -Kerran
if ($LASTEXITCODE -ne 0) {
  Write-Host ''
  Write-Host 'Testi epäonnistui. Tarkista:' -ForegroundColor Yellow
  Write-Host ' 1. LibreHardwareMonitor on käynnissä JÄRJESTELMÄNVALVOJANA'
  Write-Host ' 2. Options > Remote Web Server > Run (portti 8085)'
  Write-Host ' 3. Laiteavain on oikein'
  Write-Host 'Lisätiedot: agentti.log. Aja asennus uudelleen, kun kunnossa.'
  exit 1
}

$action = New-ScheduledTaskAction -Execute 'powershell.exe' `
  -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$agent`""
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
  -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -StartWhenAvailable
Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings `
  -Description 'Lähettää tietokoneen lämpötilat Testipenkkiin' -Force | Out-Null
Start-ScheduledTask -TaskName $taskName

Write-Host ''
Write-Host "Valmis! Agentti käynnistyy automaattisesti kirjautuessasi ja on nyt käynnissä." -ForegroundColor Green
Write-Host 'Avaa puhelimessa Testipenkki > Lämpötilat.'
