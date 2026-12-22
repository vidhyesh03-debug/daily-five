# Daily Five: first-time setup.
# Downloads the two tools Daily Five needs into E:\DailyFive\tools (nothing is installed on C:):
#   * Node.js (portable zip, checked against the official checksum)
#   * the Supabase command-line tool (runs the local database in Docker)
# Safe to run again: it skips what is already there.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'   # makes downloads much faster in Windows PowerShell
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$NodeVersion = 'v22.12.0'
$CliVersion = '2.122.1'

$Root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
if (-not $Root.ToUpper().StartsWith('E:')) {
    Write-Host "This folder is on $($Root.Substring(0,2)), not E:. Move the DailyFive folder to E:\ and run it from there." -ForegroundColor Red
    exit 1
}
$Tools = Join-Path $Root 'tools'
foreach ($d in 'tools', 'tmp', 'home', 'data') { New-Item -ItemType Directory -Force -Path (Join-Path $Root $d) | Out-Null }

# ---- 1. Node.js ----
$NodeDir = Join-Path $Tools 'node'
if (Test-Path (Join-Path $NodeDir 'node.exe')) {
    Write-Host "Node.js is already in $NodeDir"
} else {
    $name = "node-$NodeVersion-win-x64"
    $zip = Join-Path $Root "tmp\$name.zip"
    Write-Host "Downloading Node.js $NodeVersion (about 30 MB)..."
    Invoke-WebRequest -UseBasicParsing -Uri "https://nodejs.org/dist/$NodeVersion/$name.zip" -OutFile $zip
    $sums = (Invoke-WebRequest -UseBasicParsing -Uri "https://nodejs.org/dist/$NodeVersion/SHASUMS256.txt").Content
    $want = ($sums -split "`n" | Where-Object { $_ -match "\s$name\.zip$" }) -replace '\s.*$', ''
    $got = (Get-FileHash -Algorithm SHA256 $zip).Hash.ToLower()
    if (-not $want -or $got -ne $want.Trim().ToLower()) {
        Remove-Item $zip -Force
        throw "The Node.js download didn't match its official checksum, so it was deleted. Try again later."
    }
    Write-Host "Checksum OK. Unpacking..."
    Expand-Archive -Path $zip -DestinationPath $Tools -Force
    Move-Item (Join-Path $Tools $name) $NodeDir
    Remove-Item $zip -Force
}
$env:PATH = "$NodeDir;$env:PATH"

# ---- 2. Supabase command-line tool ----
$CliDir = Join-Path $Tools 'cli'
$Cli = Join-Path $CliDir 'node_modules\.bin\supabase.cmd'
if (Test-Path $Cli) {
    Write-Host "The Supabase tool is already in $CliDir"
} else {
    Write-Host "Downloading the Supabase tool $CliVersion (about 40 MB)..."
    New-Item -ItemType Directory -Force -Path $CliDir | Out-Null
    & (Join-Path $NodeDir 'npm.cmd') install --prefix $CliDir "supabase@$CliVersion" --no-fund --no-audit --loglevel=error
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path $Cli)) { throw "Installing the Supabase tool didn't work (see the messages above)." }
}
# Don't send usage statistics anywhere
& $Cli telemetry disable 2>$null | Out-Null

# ---- 3. Docker ----
$docker = Get-Command docker -ErrorAction SilentlyContinue
if (-not $docker) {
    Write-Host ""
    Write-Host "Docker Desktop isn't installed yet. See step 2 in README.txt (it installs it onto E:)." -ForegroundColor Yellow
} else {
    & docker info --format '{{.ServerVersion}}' 2>$null | Out-Null
    if ($LASTEXITCODE -ne 0) { Write-Host "Docker Desktop is installed but not running. Open it before starting Daily Five." -ForegroundColor Yellow }
    else { Write-Host "Docker Desktop is running." }
}
Write-Host ""
Write-Host "Setup finished. Everything was saved under $Root" -ForegroundColor Green
