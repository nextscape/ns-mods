<#
Registers, removes and reports the task (starts the ENGINE at logon) and the hotkey (toggles mute). The mod (hooks/commands.ts) calls it.
  install.ps1 -Action install -VHome <home> -HotKey <CTRL+ALT+M> [-EnginePath <run.exe>]   no EnginePath: no task (the ENGINE runs elsewhere)
  install.ps1 -Action remove
  install.ps1 -Action status -VHome <home>
Prints one line each: "OK <text>", "WARN <text>", "NG <text>" (the text is shown to the person, in Japanese).
#>
param(
  [ValidateSet("install", "remove", "status")][string]$Action = "status",
  [string]$VHome = "",
  [string]$HotKey = "CTRL+ALT+M",
  [string]$EnginePath = "",
  # The task and the shortcut to work on. The defaults are the names 0.2.0's setup.ps1 used, so what 0.2.0 registered is
  # replaced or removed too. The mod passes neither; tests/windows/test-install.ps1 passes names of its own
  [string]$TaskName = "VOICEVOX ENGINE (voice-notify)",
  [string]$LinkPath = ""
)
# The mod reads the output as UTF-8: write it so, or the Japanese comes out garbled
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch { }
if (-not $LinkPath) { $LinkPath = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\voice-notify ミュート切替.lnk" }
if (-not $VHome) { $VHome = Join-Path $env:USERPROFILE ".claude\voice-notify" }
$BinDir = Join-Path $VHome "bin"
# What the task runs at logon
$EngineScript = Join-Path $BinDir "start-engine.ps1"
# What the task and the shortcut run. They live in the home, so they keep working when a plugin update moves the plugin
$Copies = @("start-engine.ps1", "toggle.ps1", "play.ps1")

function Test-Stale {
  foreach ($f in $Copies) {
    $dst = Join-Path $BinDir $f
    if (-not (Test-Path -LiteralPath $dst)) { return $true }
    if ((Get-FileHash -LiteralPath $dst).Hash -ne (Get-FileHash -LiteralPath (Join-Path $PSScriptRoot $f)).Hash) { return $true }
  }
  return $false
}

# Why the task as registered cannot start the ENGINE, or $null when it can: it must run this home's start-engine.ps1,
# and that file must be there. 0.2.0's task ran bin\launch.ps1, which setup has deleted since 0.3.0
function Get-TaskFault {
  $task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  if (-not $task) { return "タスクが無い" }
  $m = [regex]::Match("$(@($task.Actions)[0].Arguments)", '-File\s+"([^"]+)"')
  $script = if ($m.Success) { $m.Groups[1].Value } else { "" }
  if ($script -ne $EngineScript) { return "{0} を呼んでいる" -f $(if ($script) { $script } else { "別のコマンド" }) }
  if (-not (Test-Path -LiteralPath $EngineScript)) { return "{0} が無い" -f $EngineScript }
  return $null
}

if ($Action -eq "status") {
  if (-not (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue)) { "WARN ログオン時起動タスクなし（外部の ENGINE を使っていないなら /voice-notify setup で登録）" }
  else {
    $fault = Get-TaskFault
    if ($fault) { "NG ログオン時起動タスクが ENGINE を起動できない（{0}）。/voice-notify setup で登録し直す" -f $fault }
    else { "OK ログオン時起動タスクあり" }
  }
  if (Test-Path -LiteralPath $LinkPath) { "OK ホットキー {0}" -f (New-Object -ComObject WScript.Shell).CreateShortcut($LinkPath).HotKey }
  else { "WARN ホットキーなし（/voice-notify setup で登録）" }
  if (Test-Stale) { "WARN bin のスクリプトがこの版と違う。/voice-notify setup をもう一度実行する" }
  exit 0
}

if ($Action -eq "remove") {
  if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) { Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false; "OK タスクを外しました" }
  else { "OK タスクはありません" }
  if (Test-Path -LiteralPath $LinkPath) { Remove-Item -LiteralPath $LinkPath -Force; "OK ホットキーを外しました" }
  else { "OK ホットキーはありません" }
  exit 0
}

New-Item -ItemType Directory $BinDir -Force | Out-Null
foreach ($f in $Copies) { Copy-Item (Join-Path $PSScriptRoot $f) (Join-Path $BinDir $f) -Force }

if ($EnginePath) {
  [IO.File]::WriteAllText((Join-Path $BinDir "engine-path.txt"), $EnginePath, (New-Object Text.UTF8Encoding $false))
  # A failure here must not pass for a registration, so each step stops on its error, and the task is read back.
  # (Until 0.4.2 the action was kept in $action, which is the parameter $Action under another case: the assignment
  # failed its ValidateSet, nothing was registered, and the line below still said OK.)
  $fault = $null
  try {
    # run.exe started directly leaves a console window open: a hidden PowerShell starts it instead
    $run = New-ScheduledTaskAction -Execute "powershell.exe" -ErrorAction Stop `
      -Argument ("-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"{0}`" -Quiet" -f $EngineScript)
    $trigger   = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME -ErrorAction Stop
    $principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited -ErrorAction Stop
    $settings  = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
      -ExecutionTimeLimit ([TimeSpan]::Zero) -StartWhenAvailable -MultipleInstances IgnoreNew -ErrorAction Stop
    Register-ScheduledTask -TaskName $TaskName -Action $run -Trigger $trigger -Principal $principal -Settings $settings -Force -ErrorAction Stop `
      -Description "voice-notify（Claude Code の音声通知）が使う VOICEVOX ENGINE をログオン時に起動する" | Out-Null
    $fault = Get-TaskFault
  } catch { $fault = $_.Exception.Message }
  if ($fault) { "NG スケジュールタスク '{0}' を登録できない: {1}" -f $TaskName, $fault }
  else { "OK スケジュールタスク '{0}'" -f $TaskName }
} else {
  if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) { Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false }
  "OK 外部の ENGINE を使うので、ログオン時の起動は登録しません"
}

# A key given to a Windows shortcut works globally, so it mutes from any window
$sc = (New-Object -ComObject WScript.Shell).CreateShortcut($LinkPath)
$sc.TargetPath       = "powershell.exe"
$sc.Arguments        = ("-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"{0}`"" -f (Join-Path $BinDir "toggle.ps1"))
$sc.WorkingDirectory = $VHome
$sc.IconLocation     = "$env:SystemRoot\System32\SndVol.exe,0"
$sc.WindowStyle      = 7
$sc.HotKey           = $HotKey
$sc.Description      = "voice-notify（Claude Code の音声通知）をミュート/解除する"
$sc.Save()
"OK ホットキー {0}（どのウィンドウからでも効く）" -f $HotKey
