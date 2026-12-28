# Keeps Mira Task running on Windows, as launchd and systemd do elsewhere. The Scheduled Task that install.ps1
# registers starts this at logon; it starts the server again whenever it stops, such as after a move-in, and keeps the
# log of the last start in logs\server.log (and of the one before in logs\server.previous.log).
# For PowerShell 5.1 and later. UTF-8 with a BOM, which PowerShell 5.1 needs.
param([Parameter(Mandatory = $true)][string]$App)

$ErrorActionPreference = 'Continue'
$logs = Join-Path $App 'logs'
New-Item -ItemType Directory -Force -Path $logs *> $null
$env:NODE_ENV = 'production'
$envFile = Join-Path $App '.env'
# As install.ps1 looks for it, to stop this server: by the whole path of its index.ts.
$index = Join-Path (Join-Path $App 'server') 'index.ts'
while ($true) {
  # The PATH of the user at logon, or a node installed since.
  $node = (Get-Command node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source
  if (-not $node -and $env:ProgramFiles) { $node = Join-Path $env:ProgramFiles 'nodejs\node.exe' }
  foreach ($kind in @('', '.err')) {
    $now = Join-Path $logs "server$kind.log"
    if (Test-Path $now) { Move-Item -Force $now (Join-Path $logs "server$kind.previous.log") }
  }
  # Quoted by hand: PowerShell 5.1 does not quote arguments with spaces in them for Start-Process.
  Start-Process -FilePath $node -WorkingDirectory $App -NoNewWindow -Wait `
    -ArgumentList @("--env-file=`"$envFile`"", "`"$index`"") `
    -RedirectStandardOutput (Join-Path $logs 'server.log') -RedirectStandardError (Join-Path $logs 'server.err.log')
  Start-Sleep -Seconds 5
}
