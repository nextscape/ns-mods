<#
Toggles mute from the hotkey (Ctrl+Alt+M or the like). setup copies it to <home>\bin\.
As with the mod (/voice-notify on, off), state\mute present means muted. The mute takes effect before it is announced, so nothing else is read meanwhile.
As there, it is not announced while an app uses the microphone (mute.whenMicInUse).
#>
# Where Windows records which app uses the microphone. tests\windows\test-scripts.ps1 passes a key of its own
param([string]$MicKey = "HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone")
# setup copies it to the home's bin\, so bin's parent is the home (surer than the environment:
# a VOICE_NOTIFY_HOME set only in Claude's settings still leads the hotkey to the same home)
$VHome = Split-Path -Parent $PSScriptRoot
if ((Split-Path -Leaf $PSScriptRoot) -ne "bin" -or -not (Test-Path -LiteralPath (Join-Path $VHome "config.json"))) {
  $VHome = "$env:VOICE_NOTIFY_HOME".Trim().TrimEnd('\', '/')
  if (-not $VHome) { $VHome = Join-Path $env:USERPROFILE ".claude\voice-notify" }
}
$MuteFile = Join-Path $VHome "state\mute"
$speaker = "metan"
$whenMicInUse = $true
try {
  $c = Get-Content (Join-Path $VHome "config.json") -Raw -Encoding UTF8 | ConvertFrom-Json
  if ($c.speaker) { $speaker = $c.speaker }
  if ($c.mute -and $c.mute.whenMicInUse -eq $false) { $whenMicInUse = $false }
} catch { }

# In use: a start time, and a stop time of 0 (as hooks/os.ts reads it)
function Test-MicInUse {
  foreach ($k in @(Get-ChildItem -LiteralPath $MicKey -Recurse -ErrorAction SilentlyContinue)) {
    $start = $k.GetValue("LastUsedTimeStart"); $stop = $k.GetValue("LastUsedTimeStop")
    if ($start -and $null -ne $stop -and $stop -eq 0) { return $true }
  }
  return $false
}

function Play([string]$Name) {
  if ($whenMicInUse -and (Test-MicInUse)) { return }
  $f = @(Get-ChildItem (Join-Path $VHome "phrases\$speaker\$Name") -Filter *.wav -ErrorAction SilentlyContinue | Select-Object -First 1)
  if ($f.Count) { & (Join-Path $PSScriptRoot "play.ps1") -Path $f[0].FullName }
}

if (Test-Path -LiteralPath $MuteFile) {
  Remove-Item -LiteralPath $MuteFile -Force -ErrorAction SilentlyContinue
  Play "unmute"
  $msg = "手動ミュートを解除（ホットキー）"
} else {
  New-Item -ItemType Directory (Split-Path $MuteFile) -Force | Out-Null
  Set-Content -LiteralPath $MuteFile -Value (Get-Date -Format o) -Encoding UTF8
  Play "mute"
  $msg = "手動ミュート（ホットキー）"
}
try {
  ("{0}  INFO voice       {1}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $msg) | Add-Content -LiteralPath (Join-Path $VHome "notify.log") -Encoding UTF8
} catch { }
