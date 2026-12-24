# start-engine.ps1 and toggle.ps1 in a home of this test's own, with a stand-in for the ENGINE, for play.ps1 and for the
# registry's microphone record. Run with pwsh on Windows; exits with the number of failures. ASCII only.
$ErrorActionPreference = 'Stop'
$scripts = Join-Path $PSScriptRoot '..\..\scripts\windows'
$id = [guid]::NewGuid().ToString('N').Substring(0, 8)
$vhome = Join-Path ([IO.Path]::GetTempPath()) "voice-notify-test-$id"
$bin = Join-Path $vhome 'bin'
$mic = "HKCU:\Software\voice-notify-test-$id"
$port = 50321
$failed = 0

function Check([bool]$Passed, [string]$What) {
  if ($Passed) { "ok   $What" } else { $script:failed++; "FAIL $What" }
}
function Invoke-Script([string]$Path, [string[]]$Arguments) {
  & powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $Path @Arguments | Out-Null
}
function Set-Config([string]$Json) { Set-Content -LiteralPath (Join-Path $vhome 'config.json') -Value $Json -Encoding UTF8 }
function Get-Text([string]$Name) {
  $f = Join-Path $vhome $Name
  if (Test-Path -LiteralPath $f) { (Get-Content -LiteralPath $f -Raw).Trim() } else { '' }
}

New-Item -ItemType Directory $bin, (Join-Path $vhome 'phrases\metan\mute'), (Join-Path $vhome 'phrases\metan\unmute') | Out-Null
try {
  # ---- start-engine.ps1: the port of config.json reaches the ENGINE
  Set-Config "{`"enginePort`":$port}"
  Copy-Item (Join-Path $scripts 'start-engine.ps1') $bin
  Set-Content -LiteralPath (Join-Path $vhome 'server.ps1') -Value @'
param([int]$Port)
# Answers until the test leaves a file named stop (or for 4 minutes at most): a probe may give up before the first answer
try {
  $l = New-Object Net.HttpListener
  $l.Prefixes.Add("http://127.0.0.1:$Port/")
  $l.Start()
  $until = (Get-Date).AddMinutes(4)
  $next = $l.BeginGetContext($null, $null)
  while ((Get-Date) -lt $until -and -not (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'stop'))) {
    if (-not $next.AsyncWaitHandle.WaitOne(200)) { continue }
    try {
      $c = $l.EndGetContext($next)
      $b = [Text.Encoding]::UTF8.GetBytes('"0.0.0"')
      $c.Response.ContentType = 'application/json'
      $c.Response.OutputStream.Write($b, 0, $b.Length)
      $c.Response.Close()
    } catch { Add-Content -LiteralPath (Join-Path $PSScriptRoot 'server-errors.txt') -Value "answer: $_" }
    $next = $l.BeginGetContext($null, $null)
  }
  $l.Stop()
} catch { Add-Content -LiteralPath (Join-Path $PSScriptRoot 'server-errors.txt') -Value "listen: $_" }
'@
  # cmd writes down what it was started with: PowerShell would take --port for a parameter of its own
  $engine = Join-Path $vhome 'run.cmd'
  Set-Content -LiteralPath $engine -Encoding ASCII -Value @'
@echo off
>"%~dp0args.txt" echo %1 %2
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0server.ps1" -Port %2
>"%~dp0stopped.txt" echo stopped
'@
  Invoke-Script (Join-Path $bin 'start-engine.ps1') @('-EnginePath', $engine, '-Quiet')
  Check ($LASTEXITCODE -eq 0) "start-engine.ps1 sees the ENGINE answer on the port it was given (exit $LASTEXITCODE) $(Get-Text 'server-errors.txt')"
  Check ((Get-Text 'args.txt') -eq "--port $port") "the ENGINE is started with --port: $(Get-Text 'args.txt')"

  # ---- toggle.ps1
  Copy-Item (Join-Path $scripts 'toggle.ps1') $bin
  Set-Content -LiteralPath (Join-Path $bin 'play.ps1') -Value @'
param([string]$Path)
$h = Split-Path -Parent $PSScriptRoot
Add-Content -LiteralPath (Join-Path $h 'played.txt') -Value ("{0}:{1}" -f (Split-Path -Leaf (Split-Path -Parent $Path)), (Test-Path -LiteralPath (Join-Path $h 'state\mute')))
'@
  foreach ($n in 'mute', 'unmute') { Set-Content -LiteralPath (Join-Path $vhome "phrases\metan\$n\01.wav") -Value 'x' }
  $mute = Join-Path $vhome 'state\mute'
  $toggle = Join-Path $bin 'toggle.ps1'
  $app = New-Item -Path "$mic\NonPackaged\app.exe" -Force
  New-ItemProperty -LiteralPath $app.PSPath -Name LastUsedTimeStart -PropertyType QWord -Value 5 | Out-Null
  New-ItemProperty -LiteralPath $app.PSPath -Name LastUsedTimeStop -PropertyType QWord -Value 9 | Out-Null

  Invoke-Script $toggle @('-MicKey', $mic)
  Check ((Test-Path -LiteralPath $mute) -and (Get-Text 'played.txt') -eq 'mute:True') "the mute is in effect before it is announced: $(Get-Text 'played.txt')"

  Set-ItemProperty -LiteralPath $app.PSPath -Name LastUsedTimeStop -Value 0
  Invoke-Script $toggle @('-MicKey', $mic)
  Check (-not (Test-Path -LiteralPath $mute)) 'the toggle works in a call'
  Check ((Get-Text 'played.txt') -eq 'mute:True') 'and is not announced there'

  Set-Config '{"mute":{"whenMicInUse":false}}'
  Invoke-Script $toggle @('-MicKey', $mic)
  Check ((Get-Text 'played.txt') -match 'mute:True\s+mute:True') 'with mute.whenMicInUse off it is announced in a call too'
} finally {
  # The stand-in runs in the home, which cannot be deleted until it has ended
  Set-Content -LiteralPath (Join-Path $vhome 'stop') -Value 'x'
  for ($i = 0; $i -lt 50 -and -not (Test-Path -LiteralPath (Join-Path $vhome 'stopped.txt')); $i++) { Start-Sleep -Milliseconds 200 }
  Remove-Item -LiteralPath $mic -Recurse -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $vhome -Recurse -Force -ErrorAction SilentlyContinue
}
exit $failed
