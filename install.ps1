# Installs Mira Task with Node.js on Windows and keeps it running; run again, it updates. See .\install.ps1 -Help.
# The same as install.sh, for PowerShell 5.1 (as in Windows) and later. Instead of launchd or systemd, a Scheduled Task
# starts it at logon and scripts\run-windows.ps1 starts it again whenever it stops. This file is UTF-8 with a BOM,
# which PowerShell 5.1 needs to read the Korean in it.
# It speaks Korean where Windows is in Korean, and English elsewhere; $env:MIRA_LANG = 'ko' or 'en' chooses.
param([switch]$Yes, [switch]$NoService, [switch]$Uninstall, [switch]$Help)

$ErrorActionPreference = 'Continue'
$lang = if ($env:MIRA_LANG) { $env:MIRA_LANG } else { (Get-UICulture).Name }
$KOREAN = $lang -like 'ko*'
# Not $KO: PowerShell does not tell names apart by case, and $ko is the parameter.
function T([string]$ko, [string]$en) { if ($KOREAN) { $ko } else { $en } }

if ($Help) {
  if ($KOREAN) {
    Write-Output @'
Mira Task를 Node.js로 설치하고, 로그인하면 켜지고 멈추면 다시 켜지게 등록합니다(작업 스케줄러). 다시 실행하면 업데이트합니다.
  .\install.ps1              설치·업데이트
  .\install.ps1 -Yes         묻지 않고 기본값으로. 기본값은 MIRA_PORT, MIRA_LAN(y/n), MIRA_LLM_URL로 줍니다
  .\install.ps1 -NoService   빌드만 하고 등록하지 않습니다. npm start로 직접 켭니다
  .\install.ps1 -Uninstall   등록을 지우고 서버를 끕니다. 데이터와 .env는 남깁니다
스크립트 실행이 막혀 있으면: powershell -ExecutionPolicy Bypass -File .\install.ps1
설정은 이 폴더의 .env, 데이터는 data, 로그는 logs\server.log에 있습니다.
'@
  } else {
    Write-Output @'
Installs Mira Task with Node.js, and registers it to start at logon and again whenever it stops (Task Scheduler). Run
it again to update.
  .\install.ps1              Install or update
  .\install.ps1 -Yes         Ask nothing and take the defaults, which MIRA_PORT, MIRA_LAN (y/n) and MIRA_LLM_URL give
  .\install.ps1 -NoService   Only build, and register nothing: start it with npm start
  .\install.ps1 -Uninstall   Remove the task and stop the server. The data and .env stay
If running scripts is disabled: powershell -ExecutionPolicy Bypass -File .\install.ps1
Settings go in .env in this folder, the data in data, the log in logs\server.log.
'@
  }
  exit 0
}

$APP = $PSScriptRoot
Set-Location $APP
$NAME = if ($env:MIRA_SERVICE) { $env:MIRA_SERVICE } else { 'Mira Task' }
$ENV_FILE = Join-Path $APP '.env'
$ASK = -not $Yes -and [Environment]::UserInteractive -and -not [Console]::IsInputRedirected
$UTF8 = New-Object System.Text.UTF8Encoding $false
# Only Windows has Scheduled Tasks; elsewhere this only builds, as with -NoService (install.sh registers a service there).
$WINDOWS = $env:OS -eq 'Windows_NT'

function Say([string]$text) { Write-Output ''; Write-Output "== $text" }
function Die([string]$text) {
  [Console]::Error.WriteLine('')
  [Console]::Error.WriteLine("$(T '설치하지 못했습니다' 'Could not install'): $text")
  exit 1
}
function Ask([string]$question, [string]$default) {
  $answer = ''
  if ($ASK) { $answer = Read-Host "$question [$default]" }
  if ($answer) { $answer.Trim() } else { $default }
}
function Setting([string]$key) {
  if (-not (Test-Path $ENV_FILE)) { return '' }
  $found = [IO.File]::ReadAllLines($ENV_FILE, $UTF8) | Where-Object { $_ -like "$key=*" } | Select-Object -Last 1
  if ($found) { $found.Substring($key.Length + 1) } else { '' }
}
# The server of this folder: the runner that the task started, and the node that it runs.
function Stop-Server {
  if (-not $WINDOWS) { return }
  if (Get-ScheduledTask -TaskName $NAME -ErrorAction SilentlyContinue) { Stop-ScheduledTask -TaskName $NAME -ErrorAction SilentlyContinue }
  $index = Join-Path $APP 'server\index.ts'
  $runner = Join-Path $APP 'scripts\run-windows.ps1'
  Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and ($_.CommandLine.Contains($index) -or $_.CommandLine.Contains($runner)) } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}

if ($Uninstall) {
  if (-not $WINDOWS) { Die (T '이 컴퓨터에는 지울 작업이 없습니다. macOS와 Linux에서는 ./install.sh --uninstall을 쓰세요.' 'There is no task to remove on this computer. On macOS and Linux use ./install.sh --uninstall.') }
  Stop-Server
  Unregister-ScheduledTask -TaskName $NAME -Confirm:$false -ErrorAction SilentlyContinue
  Write-Output (T "작업 '$NAME'을(를) 지우고 서버를 껐습니다. 데이터와 .env는 그대로 있습니다: $APP" "Removed the task '$NAME' and stopped the server. Data and .env are still in $APP")
  exit 0
}

Say (T 'Node.js 확인' 'Checking Node.js')
# The node first on PATH, and its major version; 0 when there is none.
function Find-Node {
  $found = (Get-Command node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source
  $n = 0
  if ($found) { [int]::TryParse((& $found -p "process.versions.node.split('.')[0]" | Out-String).Trim(), [ref]$n) *> $null }
  @{ Path = $found; Major = $n; Version = $(if ($found) { (& $found -v | Out-String).Trim() } else { '' }) }
}
$found = Find-Node
if ($found.Major -lt 24) {
  $now = if ($found.Path) { (T "지금은 $($found.Version)입니다($($found.Path))." "This is $($found.Version) ($($found.Path)).") } else { (T 'node가 없습니다.' 'node is missing.') }
  Write-Output "$(T 'Node.js 24 이상이 필요합니다.' 'Node.js 24 or later is needed.') $now"
  $winget = Get-Command winget -ErrorAction SilentlyContinue
  # Only when asked here: winget then asks for its terms and Windows for the right to install, of whoever runs this.
  if ($WINDOWS -and $winget -and $ASK -and ((Ask (T 'winget으로 Node.js LTS를 설치할까요? (y/n)' 'Install Node.js LTS with winget? (y/n)') 'y') -in @('y', 'Y', 'yes', '예', 'ㅛ'))) {
    # One that winget put in before is brought up to date; otherwise it is put in.
    winget list -e --id OpenJS.NodeJS.LTS *> $null
    if ($LASTEXITCODE -eq 0) { winget upgrade -e --id OpenJS.NodeJS.LTS } else { winget install -e --id OpenJS.NodeJS.LTS }
    # This PowerShell has the PATH of before: it is read again, as a new one would.
    $env:PATH = @([Environment]::GetEnvironmentVariable('Path', 'Machine'), [Environment]::GetEnvironmentVariable('Path', 'User')) -join ';'
    $found = Find-Node
    if ($found.Major -lt 24) {
      $why = if ($found.Path) { (T "설치한 뒤에도 PATH에서 먼저 찾는 node가 $($found.Version)입니다($($found.Path)). nvm-windows를 쓰면 nvm install 24와 nvm use 24를, 아니면 이전 Node.js를 지운 뒤 PowerShell을 새로 열고 다시 실행하세요." "After the install the node first on PATH is still $($found.Version) ($($found.Path)). With nvm-windows run nvm install 24 and nvm use 24; otherwise remove the older Node.js, open a new PowerShell and run this again.") } else { (T 'Node.js를 설치하지 못했습니다. 위의 winget 메시지를 보세요. PowerShell을 새로 열고 다시 실행해도 됩니다.' 'Node.js was not installed. See what winget said above. Opening a new PowerShell and running this again may do.') }
      Die $why
    }
  } else {
    Die "$(T '설치한 뒤 PowerShell을 새로 열고 다시 실행하세요' 'Install it, open a new PowerShell and run this again'): winget install -e --id OpenJS.NodeJS.LTS $(T '(또는 https://nodejs.org)' '(or https://nodejs.org)')"
  }
}
$node = $found.Path
# npm.cmd rather than npm.ps1, which a policy against scripts may stop.
$NPM = if (Get-Command npm.cmd -ErrorAction SilentlyContinue) { 'npm.cmd' } elseif (Get-Command npm -ErrorAction SilentlyContinue) { 'npm' } else { '' }
if (-not $NPM) { Die (T 'npm이 없습니다. Node.js를 다시 설치하세요.' 'npm is missing. Install Node.js again.') }
Write-Output "node $($found.Version) ($node)"
if (-not ((Test-Path package.json) -and (Test-Path server/index.ts))) { Die "$(T 'Mira Task 폴더에서 실행하세요' 'Run it in the Mira Task folder'): $APP" }

if (-not (Test-Path $ENV_FILE)) {
  Say (T '처음 설정' 'First setup')
  $port = Ask (T '포트' 'Port') $(if ($env:MIRA_PORT) { $env:MIRA_PORT } else { '4000' })
  if ($port -notmatch '^\d+$') { Die "$(T '포트는 숫자여야 합니다' 'The port has to be a number'): $port" }
  $others = Ask (T '같은 네트워크의 다른 컴퓨터에서 바로 접속하게 할까요? 같은 컴퓨터의 프록시나 Cloudflare 터널로만 들어오면 n (y/n)' 'Let other computers on the network connect directly? n if people come only through a proxy or a Cloudflare tunnel on this computer (y/n)') $(if ($env:MIRA_LAN) { $env:MIRA_LAN } else { 'y' })
  $hostName = if ($others -in @('y', 'Y', 'yes', '예', 'ㅛ')) { '0.0.0.0' } else { '127.0.0.1' }
  $llm = Ask (T 'AI 서버(LM Studio·Ollama의 OpenAI 호환 주소). 없으면 그대로 Enter' 'AI server (the OpenAI-compatible address of LM Studio or Ollama). Press Enter if there is none') $(if ($env:MIRA_LLM_URL) { $env:MIRA_LLM_URL } else { 'http://localhost:1234/v1' })
  $lines = @(
    (T '# Mira Task 설정. 다른 값은 .env.example과 README의 설정 표를 보세요. 바꾼 뒤에는 .\install.ps1을 다시 실행합니다.' '# Settings of Mira Task. For the others see .env.example and the settings table of the README. Run .\install.ps1 again after a change.'),
    "PORT=$port",
    "HOST=$hostName",
    "DATA_DIR=$(Join-Path $APP 'data')",
    "LLM_URL=$llm",
    (T '# 알림 메일과 재설정 링크에 쓸 이 서버의 주소. 비우면 팀이 마지막으로 로그인한 주소를 씁니다.' '# The address of this server in notice mail and reset links. Empty, it is where the team last logged in from.'),
    '# PUBLIC_URL=https://task.example.com',
    (T '# 매일 한 번 더 백업할 다른 디스크의 폴더' '# A folder on another disk for one more backup every day'),
    '# BACKUP_DIR=E:\mira-backup'
  )
  [IO.File]::WriteAllText($ENV_FILE, (($lines -join "`n") + "`n"), $UTF8)
  Write-Output "$(T '만들었습니다' 'Written'): $ENV_FILE"
} else {
  Write-Output "$(T '설정은 그대로 둡니다' 'Settings kept as they are'): $ENV_FILE"
}

$PORT = Setting 'PORT'; if (-not $PORT) { $PORT = '4000' }
$HOST_SET = Setting 'HOST'; if (-not $HOST_SET) { $HOST_SET = '127.0.0.1' }
$DATA_DIR = Setting 'DATA_DIR'; if (-not $DATA_DIR) { $DATA_DIR = Join-Path $APP 'data' }
if (-not [IO.Path]::IsPathRooted($DATA_DIR)) { $DATA_DIR = Join-Path $APP $DATA_DIR }

# Windows keeps the files of a running program locked, which npm ci would delete: the server stops first.
$service = $WINDOWS -and -not $NoService
if ($WINDOWS) { Stop-Server }

Say (T '패키지 설치' 'Installing packages')
& $NPM ci --no-audit --no-fund
if ($LASTEXITCODE -ne 0) { Die (T '패키지를 설치하지 못했습니다. 위의 오류를 보세요.' 'Could not install the packages. See the error above.') }

Say (T '화면 빌드' 'Building the page')
& $NPM run build
if ($LASTEXITCODE -ne 0) { Die (T '화면을 빌드하지 못했습니다. 위의 오류를 보세요.' 'Could not build the page. See the error above.') }

if (Test-Path (Join-Path $DATA_DIR 'mira.db')) {
  Say (T '업데이트 전 백업' 'Backing up before the update')
  & $node "--env-file=$ENV_FILE" server/backup.ts --auto
}

if (-not $service) {
  if (-not $WINDOWS -and -not $NoService) { Write-Output (T 'Windows가 아니어서 작업으로 등록하지 않았습니다. macOS와 Linux에서는 ./install.sh를 쓰세요.' 'Not Windows, so no task was registered. On macOS and Linux use ./install.sh.') }
  Say (T '준비되었습니다' 'Ready')
  Write-Output "$(T '실행' 'Run'): cd '$APP'; npm start"
  Write-Output "$(T '주소' 'Address'): http://localhost:$PORT"
  exit 0
}

New-Item -ItemType Directory -Force -Path (Join-Path $APP 'logs'), $DATA_DIR *> $null
Say "$(T '작업 스케줄러에 등록' 'Registering with Task Scheduler') ($NAME)"
$runner = Join-Path $APP 'scripts\run-windows.ps1'
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -WorkingDirectory $APP `
  -Argument "-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$runner`" -App `"$APP`""
$trigger = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
# Without an end, and started again by Windows too if the runner itself fails.
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
  -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew
try {
  Register-ScheduledTask -TaskName $NAME -Description 'Mira Task' -Action $action -Trigger $trigger -Settings $settings -Force -ErrorAction Stop *> $null
  Start-ScheduledTask -TaskName $NAME -ErrorAction Stop
} catch {
  Die "$(T '작업 스케줄러에 등록하지 못했습니다' 'Task Scheduler did not take it'): $($_.Exception.Message)"
}

Say (T '응답 확인' 'Waiting for an answer')
$asset = [regex]::Match([IO.File]::ReadAllText((Join-Path $APP 'dist\index.html')), 'assets/index-[^"]*\.js').Value
$log = Join-Path $APP 'logs\server.log'
for ($i = 0; $i -lt 40; $i++) {
  try { $health = Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 -Uri "http://127.0.0.1:$PORT/api/health" } catch { $health = $null }
  try { $page = Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 -Uri "http://127.0.0.1:$PORT/" } catch { $page = $null }
  if ($health -and $health.StatusCode -eq 200 -and $page -and $page.Content.Contains($asset)) {
    Write-Output (T 'Mira Task가 응답합니다.' 'Mira Task answers.')
    Write-Output "$(T '주소' 'Address'): http://localhost:$PORT"
    if ($HOST_SET -eq '0.0.0.0') {
      $ip = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
        Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' -and $_.InterfaceAlias -notmatch 'vEthernet|WSL|Loopback' } |
        Select-Object -First 1 -ExpandProperty IPAddress
      if ($ip) { Write-Output "$(T '다른 컴퓨터에서' 'From other computers'): http://${ip}:$PORT" }
      Write-Output (T '다른 컴퓨터에서 접속이 안 되면 Windows 방화벽에서 이 포트나 node.exe를 허용하세요.' 'If other computers cannot connect, allow this port or node.exe in Windows Firewall.')
    }
    try { $me = Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 -Uri "http://127.0.0.1:$PORT/api/me" } catch { $me = $null }
    if ($me -and $me.Content -match '"needsSetup":true') {
      Write-Output (T '처음 만드는 계정이 슈퍼관리자가 됩니다. 바로 접속해서 만드세요.' 'The first account made is the super administrator. Open it now and make it.')
    }
    Write-Output "$(T '로그' 'Logs'): Get-Content -Wait '$log'"
    Write-Output (T '지우기: .\install.ps1 -Uninstall (데이터는 남습니다)' 'Remove: .\install.ps1 -Uninstall (the data stays)')
    exit 0
  }
  Start-Sleep -Seconds 1
}
[Console]::Error.WriteLine("$(T '40초 안에 응답하지 않습니다. 로그를 보세요' 'No answer within 40 seconds. See the logs'): $log")
foreach ($file in @($log, (Join-Path $APP 'logs\server.err.log'))) { if (Test-Path $file) { Get-Content $file -Tail 20 } }
exit 1
