# Testipenkki – lämpötila-agentti (Windows)
# Lukee anturit LibreHardwareMonitorin web-palvelimelta (http://localhost:8085/data.json)
# ja lähettää ne Supabaseen laiteavaimella. Asennus: asenna.ps1
param(
  [string]$Config = (Join-Path $PSScriptRoot 'agentti-asetukset.json'),
  [switch]$Kerran  # lähetä yksi lukema, tulosta se ja lopeta (testaus)
)
$ErrorActionPreference = 'Stop'
$cfg = Get-Content -Raw -Encoding UTF8 $Config | ConvertFrom-Json
$interval = if ($cfg.intervalSeconds) { [int]$cfg.intervalSeconds } else { 5 }
$lhmUrl = if ($cfg.lhmUrl) { $cfg.lhmUrl } else { 'http://localhost:8085/data.json' }
$logFile = Join-Path $PSScriptRoot 'agentti.log'
$inv = [Globalization.CultureInfo]::InvariantCulture

function Write-Log([string]$msg) {
  $line = "{0:yyyy-MM-dd HH:mm:ss}  {1}" -f (Get-Date), $msg
  if ($Kerran) { Write-Host $line }
  if ((Test-Path $logFile) -and (Get-Item $logFile).Length -gt 1MB) { Move-Item $logFile "$logFile.old" -Force }
  Add-Content -Path $logFile -Value $line -Encoding UTF8
}

function Get-Kind([string]$img) {
  switch -regex ($img) {
    'cpu'                 { return 'cpu' }
    'nvidia|ati|intel|gpu' { return 'gpu' }
    'hdd|ssd|nvme'        { return 'storage' }
    'ram'                 { return 'memory' }
    'mainboard|chip'      { return 'board' }
    default               { return 'other' }
  }
}

function Get-Sensors {
  $root = Invoke-RestMethod -Uri $lhmUrl -TimeoutSec 5
  $out = New-Object System.Collections.Generic.List[object]
  $walk = {
    param($node, [int]$depth, [string]$hw, [string]$kind)
    if ($depth -eq 2) { $hw = $node.Text; $kind = Get-Kind $node.ImageURL }
    $kids = @($node.Children)
    if ($kids.Count -gt 0) { foreach ($c in $kids) { & $walk $c ($depth + 1) $hw $kind }; return }
    if (-not $hw -or -not $node.Value) { return }
    $m = [regex]::Match([string]$node.Value, '^\s*(-?[\d.,]+)\s*(\S*)')
    if (-not $m.Success) { return }
    $unit = $m.Groups[2].Value
    $type = if ($unit -match 'C$') { 'temp' } elseif ($unit -eq '%') { 'load' } elseif ($unit -eq 'RPM') { 'fan' } elseif ($unit -eq 'W') { 'power' } else { $null }
    if (-not $type) { return }
    $name = [string]$node.Text
    # Karsitaan ydinkohtaiset kuormat, jotta lukema pysyy pienenä
    if ($type -eq 'load' -and $name -match 'Core #|Thread #|D3D|Video Engine') { return }
    $toNum = { param($s) if (-not $s) { return $null }; $mm = [regex]::Match([string]$s, '-?[\d.,]+'); if (-not $mm.Success) { return $null }; [math]::Round([double]::Parse($mm.Value.Replace(',', '.'), $inv), 1) }
    $id = if ($node.SensorId) { [string]$node.SensorId } else { "$hw/$type/$name" }
    $out.Add([ordered]@{ id = $id; hw = $hw; kind = $kind; name = $name; type = $type
      value = (& $toNum $m.Groups[1].Value); min = (& $toNum $node.Min); max = (& $toNum $node.Max) })
  }
  & $walk $root 0 '' ''
  return $out
}

function Send-Reading($sensors) {
  $body = [ordered]@{ p_key = $cfg.deviceKey; p_data = [ordered]@{ host = $env:COMPUTERNAME; sensors = @($sensors) } } |
    ConvertTo-Json -Depth 6 -Compress
  Invoke-RestMethod -Method Post -Uri ($cfg.supabaseUrl.TrimEnd('/') + '/rest/v1/rpc/tb_ingest') `
    -Headers @{ apikey = $cfg.supabaseKey } -ContentType 'application/json; charset=utf-8' `
    -Body ([Text.Encoding]::UTF8.GetBytes($body)) -TimeoutSec 15
}

Write-Log "Agentti käynnistyi (väli $interval s, lähde $lhmUrl)"
$lastError = ''
while ($true) {
  try {
    $sensors = Get-Sensors
    if ($sensors.Count -eq 0) { throw 'LibreHardwareMonitor ei palauttanut antureita (käynnistä se järjestelmänvalvojana).' }
    $ok = Send-Reading $sensors
    if ($ok -ne $true) { throw 'Supabase hylkäsi lukeman – tarkista laiteavain (tai laite on poistettu).' }
    if ($lastError) { Write-Log 'Yhteys palautui.'; $lastError = '' }
    if ($Kerran) {
      $sensors | Where-Object { $_.type -eq 'temp' } | ForEach-Object { Write-Host ("{0,-28} {1,-30} {2,6} °C" -f $_.hw, $_.name, $_.value) }
      Write-Host "OK: lähetettiin $($sensors.Count) anturia." -ForegroundColor Green
      break
    }
  } catch {
    $msg = $_.Exception.Message
    if ($msg -match 'Unable to connect|actively refused|No connection could be made|Yhteyttä ei voitu') {
      $msg = "LibreHardwareMonitorin web-palvelin ei vastaa osoitteessa $lhmUrl (Options > Remote Web Server > Run)."
    }
    if ($msg -ne $lastError) { Write-Log "VIRHE: $msg"; $lastError = $msg }
    if ($Kerran) { exit 1 }
  }
  Start-Sleep -Seconds $interval
}
