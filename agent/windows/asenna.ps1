# Testipenkki – lämpötila-agentin asennus (Windows)
#
# Asentaa LibreHardwareMonitorin ja agentin käynnistymään Windowsin mukana SYSTEM-tilillä:
#  - hyväksyntä (UAC) kysytään vain KERRAN asennuksessa, ei koskaan sen jälkeen
#  - toimii heti käynnistyksen jälkeen, ilman sisäänkirjautumista
#  - käynnistyy uudelleen itsestään, jos se kaatuu
#
# Käyttö PowerShellissä tässä kansiossa:
#   powershell -ExecutionPolicy Bypass -File .\asenna.ps1                 (asennus)
#   powershell -ExecutionPolicy Bypass -File .\asenna.ps1 -Poista         (poisto)
#   powershell -ExecutionPolicy Bypass -File .\asenna.ps1 -LhmPolku "C:\LHM\LibreHardwareMonitor.exe"
param([switch]$Poista, [string]$LhmPolku = '', [string]$Laiteavain = '')
$ErrorActionPreference = 'Stop'

# --- Järjestelmänvalvojan oikeudet (ainoa hyväksyntä) ---
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
  [Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) {
  Write-Host 'Pyydetään järjestelmänvalvojan oikeudet (kerran)...' -ForegroundColor Cyan
  $args2 = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-NoExit', '-File', "`"$PSCommandPath`"")
  if ($Poista) { $args2 += '-Poista' }
  if ($LhmPolku) { $args2 += @('-LhmPolku', "`"$LhmPolku`"") }
  Start-Process powershell.exe -Verb RunAs -ArgumentList $args2
  exit 0
}

$installDir = Join-Path $env:ProgramData 'Testipenkki\agentti'
$taskAgent = 'Testipenkki lampotila-agentti'
$taskLhm = 'Testipenkki LibreHardwareMonitor'

function Remove-Install {
  foreach ($t in @($taskAgent, $taskLhm)) {
    Stop-ScheduledTask -TaskName $t -ErrorAction SilentlyContinue
    Unregister-ScheduledTask -TaskName $t -Confirm:$false -ErrorAction SilentlyContinue
  }
}

# Siirtää vanhan asennuskansion sivuun ja poistaa sen, jos mahdollista. Vanhoja tiedostoja ei muokata:
# kansion uudelleennimeäminen onnistuu yläkansion oikeuksilla, vaikka tiedostot olisivat lukossa.
function Clear-OldInstall([string]$dir) {
  Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -like '*lampotila-agentti.ps1*' -and $_.ProcessId -ne $PID } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Start-Sleep -Milliseconds 500
  if (Test-Path $dir) {
    $leaf = (Split-Path $dir -Leaf) + '.vanha-' + (Get-Date -Format 'yyyyMMddHHmmss')
    try { Rename-Item -LiteralPath $dir -NewName $leaf -ErrorAction Stop }
    catch {
      takeown /F $dir /R /A 2>&1 | Out-Null
      icacls $dir /grant '*S-1-5-32-544:(OI)(CI)F' /T /C 2>&1 | Out-Null
      try { Rename-Item -LiteralPath $dir -NewName $leaf -ErrorAction Stop }
      catch { throw "Vanhaa kansiota $dir ei voitu siirtää: $($_.Exception.Message). Käynnistä kone uudelleen ja aja asennus heti uudelleen." }
    }
  }
  # Siivotaan aiemmin sivuun siirretyt kansiot (jos jokin jää, siitä ei ole haittaa)
  Get-ChildItem (Split-Path $dir) -Directory -Filter ((Split-Path $dir -Leaf) + '.vanha-*') -ErrorAction SilentlyContinue | ForEach-Object {
    $old = $_.FullName
    try { Remove-Item -LiteralPath $old -Recurse -Force -ErrorAction Stop }
    catch {
      takeown /F $old /R /A 2>&1 | Out-Null
      icacls $old /grant '*S-1-5-32-544:(OI)(CI)F' /T /C 2>&1 | Out-Null
      Remove-Item -LiteralPath $old -Recurse -Force -ErrorAction SilentlyContinue
    }
  }
}

if ($Poista) {
  Remove-Install
  Clear-OldInstall $installDir
  Get-Process LibreHardwareMonitor -ErrorAction SilentlyContinue | Stop-Process -Force
  Remove-Item (Split-Path $installDir) -Recurse -Force -ErrorAction SilentlyContinue
  Write-Host 'Agentti ja automaattikäynnistykset poistettu.' -ForegroundColor Green
  exit 0
}

# --- Supabase-asetukset repon config.js:stä ---
$configJs = Join-Path $PSScriptRoot '..\..\config.js'
$url = ''; $key = ''
if (Test-Path $configJs) {
  $js = Get-Content -Raw -Encoding UTF8 $configJs
  $url = ([regex]::Match($js, 'SUPABASE_URL:\s*"([^"]+)"')).Groups[1].Value
  $key = ([regex]::Match($js, 'SUPABASE_KEY:\s*"([^"]+)"')).Groups[1].Value
}
if (-not $url) { $url = Read-Host 'Supabase URL (https://xxxx.supabase.co)' }
if (-not $key) { $key = Read-Host 'Supabase publishable key' }

# --- LibreHardwareMonitorin sijainti ---
if (-not $LhmPolku) {
  $p = Get-Process LibreHardwareMonitor -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($p -and $p.Path) { $LhmPolku = $p.Path }
}
if (-not $LhmPolku) {
  $cand = @("$env:ProgramFiles\LibreHardwareMonitor", "$env:USERPROFILE\Downloads", "$env:USERPROFILE\Desktop", 'C:\LibreHardwareMonitor') |
    Where-Object { Test-Path $_ } |
    ForEach-Object { Get-ChildItem $_ -Recurse -Filter LibreHardwareMonitor.exe -ErrorAction SilentlyContinue -Depth 3 } |
    Select-Object -First 1
  if ($cand) { $LhmPolku = $cand.FullName }
}
if (-not $LhmPolku) { $LhmPolku = (Read-Host 'Polku tiedostoon LibreHardwareMonitor.exe').Trim('"', ' ') }
if (-not (Test-Path $LhmPolku)) { Write-Host "Ei löydy: $LhmPolku" -ForegroundColor Red; exit 1 }
Write-Host "LibreHardwareMonitor: $LhmPolku"

# --- Laiteavain ---
if (-not $Laiteavain) {
  Write-Host ''
  Write-Host 'Liitä laiteavain (Testipenkki > Lämpötilat > + Lisää tietokone):' -ForegroundColor Cyan
  $Laiteavain = Read-Host 'Laiteavain'
}
$Laiteavain = $Laiteavain.Trim()
if ($Laiteavain -notmatch '^tbk_[0-9a-f]{48}$') { Write-Host 'Avain näyttää väärältä (pitää alkaa tbk_).' -ForegroundColor Red; exit 1 }

# --- Tiedostot ProgramDataan; asetukset vain SYSTEMin ja järjestelmänvalvojien luettavissa ---
Remove-Install
Clear-OldInstall $installDir
New-Item -ItemType Directory -Force -Path $installDir | Out-Null
Copy-Item (Join-Path $PSScriptRoot 'lampotila-agentti.ps1') $installDir -Force
$cfgPath = Join-Path $installDir 'agentti-asetukset.json'
[ordered]@{
  supabaseUrl = $url; supabaseKey = $key; deviceKey = $Laiteavain
  lhmUrl = 'http://localhost:8085/data.json'; intervalSeconds = 5
} | ConvertTo-Json | Set-Content -Path $cfgPath -Encoding UTF8
# Kansio vain SYSTEMille ja järjestelmänvalvojille; tiedostot perivät oikeudet kansiolta
icacls $installDir /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' 2>&1 | Out-Null
Get-ChildItem $installDir -File | ForEach-Object { icacls $_.FullName /reset 2>&1 | Out-Null }

# --- Ajastetut tehtävät: käynnistys Windowsin mukana, SYSTEM, korkeimmat oikeudet ---
$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
$trigger = New-ScheduledTaskTrigger -AtStartup
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
  -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew

$lhmAction = New-ScheduledTaskAction -Execute $LhmPolku -WorkingDirectory (Split-Path $LhmPolku)
Register-ScheduledTask -TaskName $taskLhm -Action $lhmAction -Trigger $trigger -Principal $principal -Settings $settings `
  -Description 'Testipenkki: anturien luku (web-palvelin localhost:8085)' -Force | Out-Null

$agentPath = Join-Path $installDir 'lampotila-agentti.ps1'
$agentAction = New-ScheduledTaskAction -Execute 'powershell.exe' `
  -Argument "-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$agentPath`""
Register-ScheduledTask -TaskName $taskAgent -Action $agentAction -Trigger $trigger -Principal $principal -Settings $settings `
  -Description 'Testipenkki: lähettää lämpötilat puhelimeen' -Force | Out-Null

# LHM:n oma "Run On Windows Startup" kysyisi oikeuksia kirjautuessa -> pois päältä
Get-ScheduledTask -ErrorAction SilentlyContinue |
  Where-Object { ($_.TaskName -like '*LibreHardwareMonitor*' -or $_.TaskPath -like '*LibreHardwareMonitor*') -and $_.TaskName -ne $taskLhm } |
  ForEach-Object { Disable-ScheduledTask -TaskName $_.TaskName -TaskPath $_.TaskPath | Out-Null; Write-Host "Poistettu käytöstä: $($_.TaskPath)$($_.TaskName)" }
Remove-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'LibreHardwareMonitor' -ErrorAction SilentlyContinue

# --- Käynnistys ja testi ---
Write-Host ''
Write-Host 'Käynnistetään LibreHardwareMonitor taustalle...'
Get-Process LibreHardwareMonitor -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 2

# Ladatut tiedostot voivat olla "Internetistä"-merkittyjä -> näkymätön varoitus estäisi käynnistyksen
Get-ChildItem (Split-Path $LhmPolku) -Recurse -File -ErrorAction SilentlyContinue | Unblock-File -ErrorAction SilentlyContinue

# Kirjoitetaan web-palvelinasetus suoraan LHM:n asetustiedostoon (LHM tallentaa sen itse vain siististi suljettaessa)
$lhmCfg = [IO.Path]::ChangeExtension($LhmPolku, '.config')
$lhmPortti = $null
try {
  [xml]$x = if (Test-Path $lhmCfg) { Get-Content -Raw $lhmCfg } else { '<?xml version="1.0" encoding="utf-8"?><configuration><appSettings /></configuration>' }
  $as = $x.SelectSingleNode('/configuration/appSettings')
  if (-not $as) { $as = $x.DocumentElement.AppendChild($x.CreateElement('appSettings')) }
  $set = @{ runWebServerMenuItem = 'true'; startMinMenuItem = 'true'; minTrayMenuItem = 'true' }
  $port = $as.SelectSingleNode("add[@key='listenerPort']")
  if (-not $port) { $set['listenerPort'] = '8085' } elseif ($port.value -ne '8085') { Write-Host "Huom: LHM:n portti on $($port.value), käytetään sitä."; $lhmPortti = $port.value }
  foreach ($k in $set.Keys) {
    $n = $as.SelectSingleNode("add[@key='$k']")
    if (-not $n) { $n = $as.AppendChild($x.CreateElement('add')); $n.SetAttribute('key', $k) }
    $n.SetAttribute('value', $set[$k])
  }
  $x.Save($lhmCfg)
  Write-Host 'LHM-asetus: Remote Web Server = päällä'
} catch { Write-Host "LHM:n asetustiedostoa ei voitu muokata: $($_.Exception.Message)" -ForegroundColor Yellow }

$lhmUrl = 'http://localhost:' + $(if ($lhmPortti) { $lhmPortti } else { '8085' }) + '/data.json'
if ($lhmPortti) { (Get-Content -Raw $cfgPath | ConvertFrom-Json) | ForEach-Object { $_.lhmUrl = $lhmUrl; $_ } | ConvertTo-Json | Set-Content $cfgPath -Encoding UTF8 }

function Wait-Lhm([int]$sec) {
  for ($i = 0; $i -lt $sec; $i++) {
    Start-Sleep -Seconds 1
    try { Invoke-RestMethod $lhmUrl -TimeoutSec 2 | Out-Null; return $true } catch {}
    if ($i % 10 -eq 9) { Write-Host "  odotetaan... ($($i + 1) s)" }
  }
  return $false
}

Start-ScheduledTask -TaskName $taskLhm
$ok = Wait-Lhm 90
if (-not $ok) {
  Write-Host ''
  Write-Host 'Järjestelmätila (SYSTEM) ei käynnistänyt web-palvelinta. Vianmääritys:' -ForegroundColor Yellow
  $info = Get-ScheduledTaskInfo -TaskName $taskLhm
  Write-Host ("  Tehtävän tulos: 0x{0:X}  Prosessi käynnissä: {1}  Portti kuuntelee: {2}" -f $info.LastTaskResult,
    [bool](Get-Process LibreHardwareMonitor -ErrorAction SilentlyContinue),
    [bool](Get-NetTCPConnection -LocalPort ([int]($lhmUrl -replace '.*:(\d+)/.*', '$1')) -State Listen -ErrorAction SilentlyContinue))
  Write-Host 'Kokeillaan varatapaa: LHM käynnistyy kirjautuessasi korotetuin oikeuksin (ei UAC-kyselyä).'
  Stop-ScheduledTask -TaskName $taskLhm -ErrorAction SilentlyContinue
  Get-Process LibreHardwareMonitor -ErrorAction SilentlyContinue | Stop-Process -Force
  $userPrincipal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Highest
  Register-ScheduledTask -TaskName $taskLhm -Action $lhmAction -Trigger (New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME") `
    -Principal $userPrincipal -Settings $settings -Description 'Testipenkki: anturien luku (web-palvelin)' -Force | Out-Null
  Start-ScheduledTask -TaskName $taskLhm
  $ok = Wait-Lhm 90
  if ($ok) { Write-Host 'Varatapa toimii. Huom: lukemat kulkevat, kun olet kirjautuneena koneelle.' -ForegroundColor Yellow }
}
if (-not $ok) {
  Write-Host 'LibreHardwareMonitorin web-palvelin ei vastaa.' -ForegroundColor Red
  Write-Host "Kokeile: avaa $LhmPolku järjestelmänvalvojana ja tarkista, että Options > Remote Web Server > Run on valittuna."
  Write-Host "Avaa sitten selaimessa $lhmUrl - jos sivu aukeaa, lähetä tämä tuloste Claudelle."
  exit 1
}

Write-Host 'Testataan yhteyttä Testipenkkiin...'
& powershell -NoProfile -ExecutionPolicy Bypass -File $agentPath -Kerran
if ($LASTEXITCODE -ne 0) { Write-Host "Testi epäonnistui – katso $installDir\agentti.log" -ForegroundColor Red; exit 1 }
Start-ScheduledTask -TaskName $taskAgent

# --- Lepotila ---
Write-Host ''
$sleep = Read-Host 'Estetäänkö koneen siirtyminen lepotilaan verkkovirralla (muuten seuranta katkeaa)? [K/e]'
if ($sleep -notmatch '^[eEnN]') {
  powercfg /change standby-timeout-ac 0
  powercfg /change hibernate-timeout-ac 0
  Write-Host 'Lepotila pois päältä verkkovirralla (näyttö voi silti sammua).'
}

Write-Host ''
Write-Host 'Valmis! Seuranta käynnistyy jatkossa Windowsin mukana ilman hyväksyntöjä tai kirjautumista.' -ForegroundColor Green
Write-Host 'Avaa puhelimessa Testipenkki > Lämpötilat.'
