# install.ps1 against a task and a shortcut of this test's own (never the real ones): what it registers, and what
# `status` says of a task that cannot start the ENGINE. Run with pwsh on Windows; exits with the number of failures.
# ASCII only: the checks look at the OK / WARN / NG each line starts with and at file names.
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch { }

$install = Join-Path $PSScriptRoot '..\..\scripts\windows\install.ps1'
$id = [guid]::NewGuid().ToString('N').Substring(0, 8)
$vhome = Join-Path ([IO.Path]::GetTempPath()) "voice-notify-test-$id"
$task = "voice-notify test $id"
$link = Join-Path $vhome 'mute.lnk'
$engine = Join-Path $vhome 'run.exe'
$failed = 0

function Invoke-Install([string[]]$Arguments) {
  @(& powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $install @Arguments -VHome $vhome -TaskName $task -LinkPath $link)
}
function Check([bool]$Passed, [string]$What) {
  if ($Passed) { "ok   $What" } else { $script:failed++; "FAIL $What" }
}
# '' when there is no such task
function Get-TaskArguments {
  $t = Get-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue
  if ($t) { "$(@($t.Actions)[0].Arguments)" } else { '' }
}

New-Item -ItemType Directory $vhome | Out-Null
Set-Content -LiteralPath $engine -Value ''
try {
  $out = Invoke-Install '-Action', 'install', '-EnginePath', $engine
  Check ($out[0] -like 'OK *') "install says OK for the task: $($out[0])"
  Check ((Get-TaskArguments) -like "*$vhome\bin\start-engine.ps1*") 'the task runs start-engine.ps1 of the home'

  $out = Invoke-Install '-Action', 'status'
  Check ($out[0] -like 'OK *') "status says OK for that task: $($out[0])"

  # What 0.2.0 registered, left behind when 0.3.0 dropped launch.ps1
  $stale = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -File `"$vhome\bin\launch.ps1`" -Action engine"
  Register-ScheduledTask -TaskName $task -Action $stale -Force | Out-Null
  $out = Invoke-Install '-Action', 'status'
  Check ($out[0] -like 'NG *launch.ps1*') "status says NG, naming the script, for a task that runs another script: $($out[0])"

  $out = Invoke-Install '-Action', 'install', '-EnginePath', $engine
  Check ($out[0] -like 'OK *' -and (Get-TaskArguments) -like '*start-engine.ps1*') 'install puts such a task right'

  Remove-Item -LiteralPath (Join-Path $vhome 'bin\start-engine.ps1')
  $out = Invoke-Install '-Action', 'status'
  Check ($out[0] -like 'NG *start-engine.ps1*') "status says NG when the script the task runs is gone: $($out[0])"
} finally {
  Invoke-Install '-Action', 'remove' | Out-Null
  Remove-Item -LiteralPath $vhome -Recurse -Force
}
Check (-not (Get-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue)) 'remove takes the task away'
exit $failed
