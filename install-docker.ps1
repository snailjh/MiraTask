# Installs and starts Mira Task with Docker on Windows; run again, it updates. See .\install-docker.ps1 -Help.
# The same as install-docker.sh, for PowerShell 5.1 (as in Windows) and later. This file is UTF-8 with a BOM, which
# PowerShell 5.1 needs to read the Korean in it.
# It speaks Korean where Windows is in Korean, and English elsewhere; $env:MIRA_LANG = 'ko' or 'en' chooses.
param([switch]$Yes, [switch]$Ollama, [switch]$Image, [switch]$Help)

$ErrorActionPreference = 'Continue'
$lang = if ($env:MIRA_LANG) { $env:MIRA_LANG } else { (Get-UICulture).Name }
$KOREAN = $lang -like 'ko*'
# T KOREAN ENGLISH: the one of the language chosen.
# Not $KO: PowerShell does not tell names apart by case, and $ko is the parameter.
function T([string]$ko, [string]$en) { if ($KOREAN) { $ko } else { $en } }

if ($Help) {
  if ($KOREAN) {
    Write-Output @'
Mira Task를 Docker로 설치하고 켭니다. 다시 실행하면 업데이트합니다.
  .\install-docker.ps1            설치·업데이트
  .\install-docker.ps1 -Ollama    AI(Ollama, Gemma 4 E4B와 bge-m3, 약 10GB)도 컨테이너로
  .\install-docker.ps1 -Image     이 폴더에서 빌드하지 않고 배포된 이미지를 받습니다
  .\install-docker.ps1 -Yes       묻지 않고 기본값으로. 기본값은 MIRA_PORT, PUBLIC_URL, MIRA_BACKUP_HOST로 줍니다
스크립트 실행이 막혀 있으면: powershell -ExecutionPolicy Bypass -File .\install-docker.ps1
이 폴더(저장소)에서 실행하면 이 폴더의 코드로 이미지를 빌드합니다. compose.yaml만 있는 폴더에서는
배포된 이미지(ghcr.io/snailjh/miratask)를 받습니다. 설정은 이 폴더의 .env, 데이터는 mira-data 볼륨에 둡니다.
매일 백업은 Docker 밖의 폴더(기본은 이 폴더의 mira-backups)에도 남깁니다. .env의 MIRA_BACKUP_HOST가 그 폴더입니다.
'@
  } else {
    Write-Output @'
Installs and starts Mira Task with Docker. Run it again to update.
  .\install-docker.ps1            Install or update
  .\install-docker.ps1 -Ollama    The AI in a container too (Ollama, with Gemma 4 E4B and bge-m3, about 10 GB)
  .\install-docker.ps1 -Image     Take the released image instead of building from this folder
  .\install-docker.ps1 -Yes       Ask nothing and take the defaults, which MIRA_PORT, PUBLIC_URL and MIRA_BACKUP_HOST give
If running scripts is disabled: powershell -ExecutionPolicy Bypass -File .\install-docker.ps1
Run in this folder (the repository), it builds the image from the code here. In a folder with only compose.yaml it
takes the released image (ghcr.io/snailjh/miratask). Settings go in the .env of this folder, data in the mira-data
volume. The daily backups are also kept in a folder outside Docker (mira-backups in this folder unless another is
given): MIRA_BACKUP_HOST in .env.
'@
  }
  exit 0
}

$DIR = $PSScriptRoot
Set-Location $DIR
$COMPOSE_URL = if ($env:MIRA_COMPOSE_URL) { $env:MIRA_COMPOSE_URL } else { 'https://raw.githubusercontent.com/snailjh/MiraTask/main/compose.yaml' }
$ASK = -not $Yes -and [Environment]::UserInteractive -and -not [Console]::IsInputRedirected
$ENV_FILE = Join-Path $DIR '.env'
# Files as Docker reads them: UTF-8 without a BOM, lines ending in LF.
$UTF8 = New-Object System.Text.UTF8Encoding $false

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
function Lines { if (Test-Path $ENV_FILE) { @([IO.File]::ReadAllLines($ENV_FILE, $UTF8)) } else { @() } }
function Setting([string]$key) {
  $found = Lines | Where-Object { $_ -like "$key=*" } | Select-Object -Last 1
  if ($found) { $found.Substring($key.Length + 1) } else { '' }
}
function Has([string]$key) { [bool](Lines | Where-Object { $_ -like "$key=*" }) }
function Write-Env([string[]]$lines) { [IO.File]::WriteAllText($ENV_FILE, (($lines -join "`n") + "`n"), $UTF8) }
function Add-Env([string[]]$lines) { Write-Env (@(Lines) + $lines) }

Say (T 'Docker 확인' 'Checking Docker')
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
  Die "$(T 'docker가 없습니다. Docker Desktop을 설치하세요' 'docker is missing. Install Docker Desktop'): https://docs.docker.com/desktop/setup/install/windows-install/"
}
docker info *> $null
if ($LASTEXITCODE -ne 0) {
  Die (T 'Docker가 켜져 있지 않습니다. Docker Desktop을 켜고, 엔진이 다 뜬 뒤 다시 실행하세요.' 'Docker is not running. Start Docker Desktop and run this again once its engine is up.')
}
# Docker Desktop keeps logins with a helper of its own, which a terminal opened before it was installed does not have
# on PATH yet: pulling or building then fails with "docker-credential-desktop not found".
$conf = Join-Path $(if ($env:DOCKER_CONFIG) { $env:DOCKER_CONFIG } else { Join-Path $HOME '.docker' }) 'config.json'
$helper = ''
if (Test-Path $conf) {
  $m = [regex]::Match([IO.File]::ReadAllText($conf), '"credsStore"\s*:\s*"([^"]*)"')
  if ($m.Success) { $helper = $m.Groups[1].Value }
}
if ($helper -and -not (Get-Command "docker-credential-$helper" -ErrorAction SilentlyContinue)) {
  # Where Docker Desktop puts it on Windows, and on a Mac.
  $places = @()
  if ($env:ProgramFiles) { $places += Join-Path $env:ProgramFiles 'Docker\Docker\resources\bin' }
  $places += Join-Path (Join-Path $HOME '.docker') 'bin'
  $bin = $places | Where-Object { (Test-Path (Join-Path $_ "docker-credential-$helper.exe")) -or (Test-Path (Join-Path $_ "docker-credential-$helper")) } | Select-Object -First 1
  if ($bin) { $env:PATH = "$env:PATH$([IO.Path]::PathSeparator)$bin" }
  else {
    Die (T "Docker 설정($conf)이 로그인 정보를 docker-credential-$helper(으)로 다루라고 하는데, 그 프로그램이 없습니다. Docker Desktop을 막 설치했다면 PowerShell을 새로 열고 다시 실행하세요. Docker Desktop을 지웠다면 그 파일에서 `"credsStore`" 줄을 지우세요." `
      "The Docker settings ($conf) have logins kept by docker-credential-$helper, which is not installed. If Docker Desktop was just installed, open a new PowerShell and run this again. If Docker Desktop was removed, delete the `"credsStore`" line of that file.")
  }
}
$version = (docker compose version --short 2>$null | Out-String).Trim()
if (-not $version) { Die (T 'docker compose(v2)가 없습니다. Docker Desktop을 새로 설치하세요.' 'docker compose (v2) is missing. Install Docker Desktop again.') }
# required: false of env_file needs 2.24.
$parts = $version.TrimStart('v').Split('.')
if (-not ([int]$parts[0] -gt 2 -or ([int]$parts[0] -eq 2 -and [int]$parts[1] -ge 24))) {
  Die (T "Docker Compose 2.24 이상이 필요합니다. 지금은 ${version}입니다." "Docker Compose 2.24 or later is needed. This is $version.")
}
Write-Output "Docker $((docker version --format '{{.Server.Version}}' | Out-String).Trim()), Compose $version"

if (-not (Test-Path compose.yaml)) {
  Say (T 'compose.yaml 받기' 'Downloading compose.yaml')
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
  try { Invoke-WebRequest -UseBasicParsing -Uri $COMPOSE_URL -OutFile compose.yaml }
  catch { Die "$(T 'compose.yaml을 받지 못했습니다' 'Could not download compose.yaml'): $COMPOSE_URL" }
}

if (-not (Test-Path $ENV_FILE)) {
  Say (T '처음 설정' 'First setup')
  $port = Ask (T '이 컴퓨터에서 쓸 포트' 'Port on this computer') $(if ($env:MIRA_PORT) { $env:MIRA_PORT } else { '4000' })
  if ($port -notmatch '^\d+$') { Die "$(T '포트는 숫자여야 합니다' 'The port has to be a number'): $port" }
  $url = Ask (T '팀이 접속할 주소(알림 메일과 재설정 링크에 씁니다). 모르면 그대로 Enter' 'The address the team opens (for notice mail and reset links). Press Enter if not known') "$env:PUBLIC_URL"
  $lines = @(
    (T '# Mira Task(Docker) 설정. 다른 값은 .env.example과 README의 설정 표를 보세요.' '# Settings of Mira Task (Docker). For the others see .env.example and the settings table of the README.'),
    (T '# 바꾼 뒤에는 .\install-docker.ps1을 다시 실행합니다.' '# Run .\install-docker.ps1 again after a change.'),
    "MIRA_PORT=$port",
    $(if ($url) { "PUBLIC_URL=$url" } else { '# PUBLIC_URL=https://task.example.com' }),
    (T '# 관리 → 업데이트에 PowerShell 명령을 보여 줍니다.' '# Administration → Update shows the commands for PowerShell.'),
    'MIRA_SHELL=powershell'
  )
  if ($Ollama) { $lines += @('COMPOSE_PROFILES=ollama', 'LLM_URL=http://ollama:11434/v1', 'EMBED_MODEL=bge-m3') }
  else {
    $lines += @(
      (T '# AI 서버. 기본은 이 컴퓨터의 LM Studio(http://host.docker.internal:1234/v1)입니다.' '# The AI server. By default LM Studio on this computer (http://host.docker.internal:1234/v1).'),
      '# LLM_URL=http://192.168.0.10:1234/v1'
    )
  }
  Write-Env $lines
  Write-Output "$(T '만들었습니다' 'Written'): $ENV_FILE"
} else {
  Write-Output "$(T '설정은 그대로 둡니다' 'Settings kept as they are'): $ENV_FILE"
  if ($Ollama -and -not (Lines | Where-Object { $_ -match '^COMPOSE_PROFILES=.*ollama' })) {
    Add-Env @('', '# -Ollama', 'COMPOSE_PROFILES=ollama', 'LLM_URL=http://ollama:11434/v1', 'EMBED_MODEL=bge-m3')
    Write-Output (T 'AI를 Ollama로 바꿨습니다(.env 끝에 추가).' 'The AI is now Ollama (added at the end of .env).')
  }
  if (-not (Has 'MIRA_SHELL')) { Add-Env @('MIRA_SHELL=powershell') }
}

# The volume is inside Docker, and a reset of Docker Desktop or `docker compose down -v` takes it away with the backups
# in it: a copy of every daily backup goes to a folder of this computer as well, which compose.override.yaml (read by
# docker compose with compose.yaml) puts at /backup in the container.
$OVERRIDE = Join-Path $DIR 'compose.override.yaml'
$MARK = '# MIRA_BACKUP_HOST'
function Is-Ours { (Test-Path $OVERRIDE) -and ((Get-Content $OVERRIDE -TotalCount 1) -like "$MARK*") }
if (-not (Has 'MIRA_BACKUP_HOST') -and -not (Has 'BACKUP_DIR')) {
  Say (T 'Docker 밖의 백업 폴더' 'Backup folder outside Docker')
  Write-Output (T '데이터는 Docker 안의 볼륨에 있어서, Docker를 초기화하거나 지우면 그 안의 백업까지 함께 사라집니다.' 'The data is in a volume inside Docker: resetting or removing Docker takes the backups in it away too.')
  Write-Output (T '매일 백업을 이 컴퓨터의 폴더에도 남깁니다. 외장 디스크나 NAS의 폴더면 더 좋습니다. 쓰지 않으려면 - 를 적습니다.' 'Every daily backup is also kept in a folder of this computer, better on an external disk or a NAS. Type - for none.')
  $default = if ($null -ne $env:MIRA_BACKUP_HOST) { $env:MIRA_BACKUP_HOST } else { Join-Path $DIR 'mira-backups' }
  $hostDir = Ask (T '백업 폴더' 'Backup folder') $default
  if ($hostDir -in @('-', 'none', '없음')) { $hostDir = '' }
  if ($hostDir) {
    if ($hostDir -like '~*') { $hostDir = $HOME + $hostDir.Substring(1) }
    if (-not [IO.Path]::IsPathRooted($hostDir)) { $hostDir = Join-Path $DIR $hostDir }
    if ($hostDir.Contains('"')) { Die "$(T '폴더 이름에 " 는 쓸 수 없습니다' 'A folder name cannot have " in it'): $hostDir" }
  }
  Add-Env @('', (T '# Docker 밖의 백업 폴더. compose.override.yaml이 컨테이너의 /backup에 연결합니다. 비우면 쓰지 않습니다.' '# The backup folder outside Docker, which compose.override.yaml puts at /backup in the container. Empty: none.'), "MIRA_BACKUP_HOST=$hostDir")
}
$BACKUP_HOST = Setting 'MIRA_BACKUP_HOST'
if ($BACKUP_HOST) {
  # A disk that is not there: the folder would be made somewhere else in its place.
  $root = [IO.Path]::GetPathRoot($BACKUP_HOST)
  if ($root -and -not (Test-Path $root)) {
    Die (T "${root} 디스크가 연결되어 있지 않습니다. 연결하고 다시 실행하거나, .env의 MIRA_BACKUP_HOST를 바꾸세요." "The disk $root is not connected. Connect it and run this again, or change MIRA_BACKUP_HOST in .env.")
  }
  New-Item -ItemType Directory -Force -Path $BACKUP_HOST *> $null
  if (-not (Test-Path $BACKUP_HOST)) { Die "$(T '백업 폴더를 만들지 못했습니다' 'Could not make the backup folder'): $BACKUP_HOST" }
  if ((Test-Path $OVERRIDE) -and -not (Is-Ours)) {
    Write-Output "$(T 'compose.override.yaml을 직접 만들어 두어 그대로 둡니다. 거기에 백업 폴더를 /backup으로 연결해 주세요' 'compose.override.yaml was written by hand and is kept: put the backup folder at /backup there'): $BACKUP_HOST"
  } else {
    # Single quotes in YAML keep the backslashes of a Windows path; $ is doubled for docker compose.
    $source = "'" + $BACKUP_HOST.Replace("'", "''").Replace('$', '$$') + "'"
    [IO.File]::WriteAllText($OVERRIDE, ((@(
      "${MARK}: $(T '.\install-docker.ps1이 .env의 MIRA_BACKUP_HOST로 만듭니다. 바꾸려면 .env를 고치고 다시 실행하세요.' 'written by .\install-docker.ps1 from MIRA_BACKUP_HOST in .env. Change it there and run this again.')",
      'services:', '  app:', '    volumes:', '      - type: bind', "        source: $source", '        target: /backup'
    ) -join "`n") + "`n"), $UTF8)
  }
  if (-not (Lines | Where-Object { $_ -eq 'BACKUP_DIR=/backup' })) { Add-Env @('BACKUP_DIR=/backup') }
  Write-Output "$(T 'Docker 밖의 백업 폴더' 'Backup folder outside Docker'): $BACKUP_HOST"
} elseif (Has 'MIRA_BACKUP_HOST') {
  # Not any more: nor is /backup there for the server.
  if (Is-Ours) { Remove-Item $OVERRIDE }
  if (Lines | Where-Object { $_ -eq 'BACKUP_DIR=/backup' }) { Write-Env @(Lines | Where-Object { $_ -ne 'BACKUP_DIR=/backup' }) }
}

$PORT = Setting 'MIRA_PORT'
if (-not $PORT) { $PORT = '4000' }
if ((Setting 'LLM_URL') -match 'localhost|127\.0\.0\.1') {
  Write-Output (T '주의: .env의 LLM_URL이 localhost입니다. 컨테이너 안의 localhost는 컨테이너 자신이라 AI 서버에 닿지 않습니다.' 'Note: LLM_URL in .env is localhost. Inside the container localhost is the container itself, not the AI server.')
  Write-Output (T '      이 컴퓨터의 AI 서버라면 http://host.docker.internal:1234/v1 로 바꾸세요.' '      For an AI server on this computer, change it to http://host.docker.internal:1234/v1.')
}

# Running now: back up before the new version takes over.
$running = (docker compose ps -q --status running app 2>$null | Out-String).Trim()
if ($running) {
  Say (T '업데이트 전 백업' 'Backing up before the update')
  docker compose exec -T app node server/backup.ts --auto
  if ($LASTEXITCODE -ne 0) { Write-Output (T '백업하지 못했습니다. 계속합니다(서버도 DB가 바뀌기 전에 백업합니다).' 'Could not back up. Going on (the server also backs up before the database changes).') }
}

if (-not $Image -and (Test-Path Dockerfile) -and (Test-Path server/index.ts)) {
  Say (T '이 폴더의 코드로 이미지 빌드' 'Building the image from the code here')
  docker compose build app
  if ($LASTEXITCODE -ne 0) { Die (T '이미지를 빌드하지 못했습니다. 위의 오류를 보세요.' 'Could not build the image. See the error above.') }
} else {
  Say (T '배포된 이미지 받기' 'Pulling the released image')
  docker compose pull app
  if ($LASTEXITCODE -ne 0) {
    Die (T '이미지를 받지 못했습니다. 저장소를 받아(git clone) 그 폴더에서 .\install-docker.ps1을 실행하면 직접 빌드합니다.' 'Could not pull the image. Clone the repository (git clone) and run .\install-docker.ps1 in it to build the image there.')
  }
}

Say (T '켜기' 'Starting')
docker compose up -d
if ($LASTEXITCODE -ne 0) { Die (T '컨테이너를 켜지 못했습니다. 위의 오류를 보세요.' 'Could not start the container. See the error above.') }
if (Lines | Where-Object { $_ -match '^COMPOSE_PROFILES=.*ollama' }) {
  Write-Output "$(T 'Ollama 모델을 처음 받는 데는 시간이 걸립니다(약 10GB). 보기' 'The first download of the Ollama models takes a while (about 10 GB). Watch it'): docker compose logs -f ollama-models"
}

# That the container sees the folder and can write in it: a folder that Docker Desktop does not share with it is made
# inside Docker instead, where the backups would be lost all the same.
function Check-BackupFolder {
  if (-not $BACKUP_HOST) { return }
  $mark = "mira-$([DateTimeOffset]::Now.ToUnixTimeSeconds())-$PID"
  $probe = Join-Path $BACKUP_HOST '.mira-check'
  try { [IO.File]::WriteAllText($probe, $mark, $UTF8) } catch {}
  $seen = (docker compose exec -T app cat /backup/.mira-check 2>$null | Out-String).Trim()
  docker compose exec -T app sh -c 'touch /backup/.mira-write && rm /backup/.mira-write' 2>$null
  if ($seen -eq $mark -and $LASTEXITCODE -eq 0) {
    Write-Output "$(T '매일 백업이 Docker 밖에도 남습니다' 'The daily backups are kept outside Docker too'): $BACKUP_HOST"
  } else {
    Write-Output (T '주의: 컨테이너가 백업 폴더를 보지 못하거나 쓰지 못합니다. 백업은 Docker 안에만 남습니다.' 'Note: the container cannot see or write the backup folder. The backups stay inside Docker only.')
    Write-Output (T '      Docker Desktop의 Settings → Resources → File sharing에 그 폴더를 넣고, .\install-docker.ps1을 다시 실행하세요.' '      Add the folder under Settings → Resources → File sharing of Docker Desktop, then run .\install-docker.ps1 again.')
  }
  Remove-Item $probe -ErrorAction SilentlyContinue
}

Say (T '응답 확인' 'Waiting for an answer')
for ($i = 0; $i -lt 60; $i++) {
  try { $health = Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 -Uri "http://127.0.0.1:$PORT/api/health" } catch { $health = $null }
  if ($health -and $health.StatusCode -eq 200) {
    Write-Output (T 'Mira Task가 응답합니다.' 'Mira Task answers.')
    Write-Output "$(T '주소' 'Address'): http://localhost:$PORT"
    $ip = $null
    if (Get-Command Get-NetIPAddress -ErrorAction SilentlyContinue) {
      $ip = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
        Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' -and $_.InterfaceAlias -notmatch 'vEthernet|WSL|Loopback' } |
        Select-Object -First 1 -ExpandProperty IPAddress
    }
    if ($ip) { Write-Output "$(T '다른 컴퓨터에서' 'From other computers'): http://${ip}:$PORT" }
    try { $me = Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 -Uri "http://127.0.0.1:$PORT/api/me" } catch { $me = $null }
    if ($me -and $me.Content -match '"needsSetup":true') {
      Write-Output (T '처음 만드는 계정이 슈퍼관리자가 됩니다. 바로 접속해서 만드세요.' 'The first account made is the super administrator. Open it now and make it.')
    }
    Check-BackupFolder
    Write-Output "$(T '로그' 'Logs'): docker compose logs -f app"
    Write-Output (T '끄기: docker compose down (데이터는 mira-data 볼륨에 남습니다)' 'Stop: docker compose down (the data stays in the mira-data volume)')
    exit 0
  }
  Start-Sleep -Seconds 1
}
[Console]::Error.WriteLine((T '60초 안에 응답하지 않습니다. 로그:' 'No answer within 60 seconds. Logs:'))
docker compose logs --tail 30 app
exit 1
