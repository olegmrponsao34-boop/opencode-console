[CmdletBinding()]
param(
    [switch]$Unattended,
    [switch]$PinFromStdin,
    [string]$InstallDir = "$env:ProgramFiles\OpenCode Console",
    [string]$DataDir = "$env:ProgramData\OpenCode Console"
)

$ErrorActionPreference = 'Stop'
$NodeRequirement = '20.19+ or 22.12+'
$TaskName = 'OpenCode Console Dashboard'
$SourceDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$EnvFile = Join-Path $DataDir 'opencode-console.env'
$AuthFile = Join-Path $DataDir 'auth.json'
$StateDir = Join-Path $DataDir 'state'
$VaultDir = Join-Path $StateDir 'vault'
$BackupDir = Join-Path $DataDir 'backups'

function Write-Step([string]$Message) {
    Write-Host "[OpenCode] $Message" -ForegroundColor Green
}

function Assert-Administrator {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = New-Object Security.Principal.WindowsPrincipal($identity)
    if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
        throw 'Run this installer from an elevated Windows PowerShell session.'
    }
}

function Get-NodeCommand {
    $node = Get-Command node.exe -ErrorAction SilentlyContinue
    if (-not $node) {
        $winget = Get-Command winget.exe -ErrorAction SilentlyContinue
        if ($winget) {
            Write-Step 'Installing Node.js LTS with winget'
            & $winget.Source install --id OpenJS.NodeJS.LTS --exact --silent --accept-package-agreements --accept-source-agreements
            if ($LASTEXITCODE -ne 0) { throw 'winget could not install Node.js LTS.' }
        } else {
            if ((Get-CimInstance Win32_OperatingSystem).OSArchitecture -ne '64-bit') {
                throw 'The automatic Node.js installer supports x64 Windows Server only.'
            }
            Write-Step 'Installing official Node.js 22 LTS MSI (winget is unavailable)'
            [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
            $nodeBase = 'https://nodejs.org/dist/latest-v22.x/'
            $tempDir = Join-Path $env:TEMP ("opencode-node-" + [Guid]::NewGuid().ToString('N'))
            New-Item -ItemType Directory -Path $tempDir | Out-Null
            try {
                $sumsFile = Join-Path $tempDir 'SHASUMS256.txt'
                Invoke-WebRequest -UseBasicParsing -Uri ($nodeBase + 'SHASUMS256.txt') -OutFile $sumsFile
                $sums = Get-Content -LiteralPath $sumsFile -Raw
                $match = [regex]::Match($sums, '(?m)^([0-9a-f]{64})  (node-v22\.[0-9.]+-x64\.msi)$')
                if (-not $match.Success) { throw 'Could not identify the official Node.js x64 MSI.' }
                $expectedHash = $match.Groups[1].Value
                $msiName = $match.Groups[2].Value
                $msiFile = Join-Path $tempDir $msiName
                Invoke-WebRequest -UseBasicParsing -Uri ($nodeBase + $msiName) -OutFile $msiFile
                $actualHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $msiFile).Hash.ToLowerInvariant()
                if ($actualHash -ne $expectedHash) { throw 'Node.js MSI SHA-256 verification failed.' }
                $install = Start-Process msiexec.exe -ArgumentList @('/i', "`"$msiFile`"", '/qn', '/norestart') -Wait -PassThru
                if ($install.ExitCode -notin @(0, 3010)) { throw "Node.js MSI failed with exit code $($install.ExitCode)." }
            } finally {
                Remove-Item -LiteralPath $tempDir -Recurse -Force -ErrorAction SilentlyContinue
            }
        }
        $env:Path = "$env:ProgramFiles\nodejs;$env:Path"
        $node = Get-Command node.exe -ErrorAction SilentlyContinue
    }
    if (-not $node) { throw 'Node.js installation completed, but node.exe is not available in PATH.' }
    & $node.Source -e 'const [major, minor] = process.versions.node.split(".").map(Number); process.exit((major === 20 && minor >= 19) || (major === 22 && minor >= 12) || major > 22 ? 0 : 1);'
    if ($LASTEXITCODE -ne 0) { throw "Node.js $NodeRequirement is required; found $(& $node.Source --version)." }
    return $node.Source
}

function Import-ExistingConfig {
    if (-not (Test-Path -LiteralPath $EnvFile)) { return }
    Get-Content -LiteralPath $EnvFile | ForEach-Object {
        if ($_ -and -not $_.StartsWith('#')) {
            $parts = $_.Split('=', 2)
            if ($parts.Count -eq 2) {
                if ($parts[0] -eq 'OPENCODE_AUTH_FILE') { $script:AuthFile = $parts[1] }
                if ($parts[0] -eq 'OPENCODE_STATE_DIR') { $script:StateDir = $parts[1] }
                if ($parts[0] -eq 'OPENCODE_VAULT_DIR') { $script:VaultDir = $parts[1] }
            }
        }
    }
}

function Backup-ExistingState {
    $items = @($InstallDir, $EnvFile, $AuthFile, $StateDir) | Where-Object { Test-Path -LiteralPath $_ }
    if (-not (Test-Path -LiteralPath $StateDir) -and (Test-Path -LiteralPath $VaultDir)) { $items += $VaultDir }
    if ($items.Count -eq 0) { return }
    New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null
    $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
    $backup = Join-Path $BackupDir "opencode-console-preinstall-$stamp.zip"
    Compress-Archive -LiteralPath $items -DestinationPath $backup -CompressionLevel Optimal
    Write-Step "Existing application/auth/vault state backed up to $backup"
}

function Initialize-AuthState([string]$NodePath, [string]$Pin) {
    if ($Pin -notmatch '^\d{4,32}$') { throw 'PIN must contain 4-32 digits.' }
    $server = Join-Path $InstallDir 'web-server.cjs'
    $helper = @'
let value = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", chunk => { value += chunk; });
process.stdin.on("end", () => {
  try {
    const initialized = require(process.argv[2]).initPin(value.trim());
    if (!initialized) throw new Error("auth state already exists");
    console.log("Initialized PIN hash");
  } catch (error) { console.error(error.message); process.exit(1); }
});
'@
    $helperFile = Join-Path $DataDir 'init-auth.cjs'
    $helper | Set-Content -LiteralPath $helperFile -Encoding ASCII
    try {
        $startInfo = New-Object Diagnostics.ProcessStartInfo
        $startInfo.FileName = $NodePath
        $startInfo.Arguments = '"' + $helperFile.Replace('"', '\"') + '" "' + $server.Replace('"', '\"') + '"'
        $startInfo.UseShellExecute = $false
        $startInfo.RedirectStandardInput = $true
        $startInfo.RedirectStandardOutput = $true
        $startInfo.RedirectStandardError = $true
        $startInfo.CreateNoWindow = $true
        $startInfo.EnvironmentVariables['OPENCODE_AUTH_FILE'] = $AuthFile
        $process = New-Object Diagnostics.Process
        $process.StartInfo = $startInfo
        [void]$process.Start()
        $process.StandardInput.WriteLine($Pin)
        $process.StandardInput.Close()
        $stdout = $process.StandardOutput.ReadToEnd()
        $stderr = $process.StandardError.ReadToEnd()
        $process.WaitForExit()
        if ($process.ExitCode -ne 0) { throw "Could not initialize auth state: $stderr" }
        Write-Step $stdout.Trim()
    } finally {
        Remove-Item -LiteralPath $helperFile -Force -ErrorAction SilentlyContinue
    }
}

Assert-Administrator
Write-Step 'Windows Server support installs the dashboard only; ttyd, tmux, and Linux terminal/session actions are unavailable.'
$NodePath = Get-NodeCommand
$NpmPath = Join-Path (Split-Path -Parent $NodePath) 'npm.cmd'
if (-not (Test-Path -LiteralPath $NpmPath)) { throw 'npm.cmd was not found next to node.exe.' }

Import-ExistingConfig
Backup-ExistingState
New-Item -ItemType Directory -Force -Path $InstallDir, $DataDir, $StateDir, $VaultDir | Out-Null

if ((Resolve-Path -LiteralPath $SourceDir).Path -ne (Resolve-Path -LiteralPath $InstallDir).Path) {
    Write-Step "Copying release to $InstallDir"
    Get-ChildItem -LiteralPath $SourceDir -Force | Where-Object { $_.Name -notin @('node_modules', 'releases') } | ForEach-Object {
        Copy-Item -LiteralPath $_.FullName -Destination $InstallDir -Recurse -Force
    }
}

Push-Location $InstallDir
try {
    & $NpmPath ci --omit=dev
    if ($LASTEXITCODE -ne 0) { throw 'npm ci failed.' }
    & $NpmPath run build
    if ($LASTEXITCODE -ne 0) { throw 'npm run build failed.' }
} finally {
    Pop-Location
}

if (Test-Path -LiteralPath $AuthFile) {
    $authState = Get-Content -LiteralPath $AuthFile -Raw | ConvertFrom-Json
    $secret = if ($authState.pin) { $authState.pin } else { $authState.setup }
    if ($authState.version -ne 1 -or -not $secret.hash -or -not $secret.salt) {
        throw "Existing auth state is invalid; backup was preserved and the file was not changed: $AuthFile"
    }
    Write-Step 'Existing auth state preserved; the current PIN was not changed.'
} else {
    if ($PinFromStdin) {
        $pin = [Console]::In.ReadLine()
    } elseif ($env:OPENCODE_PIN) {
        $pin = $env:OPENCODE_PIN
    } elseif (-not $Unattended) {
        $securePin = Read-Host 'Dashboard PIN (4-32 digits)' -AsSecureString
        $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePin)
        try { $pin = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) }
        finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
    } else {
        throw 'A new installation requires OPENCODE_PIN or -PinFromStdin.'
    }
    Initialize-AuthState $NodePath $pin
    $pin = $null
}

if (-not (Test-Path -LiteralPath $EnvFile)) {
    @(
        'PUBLIC_HOST=127.0.0.1'
        'PORT=8082'
        "OPENCODE_AUTH_FILE=$AuthFile"
        "OPENCODE_STATE_DIR=$StateDir"
        "OPENCODE_VAULT_DIR=$VaultDir"
        'SESSION_MS=3600000'
    ) | Set-Content -LiteralPath $EnvFile -Encoding ASCII
}

$envLines = Get-Content -LiteralPath $EnvFile | Where-Object { $_ -notmatch '^OPENCODE_PIN=' }
$envLines | Set-Content -LiteralPath $EnvFile -Encoding ASCII
$env:OPENCODE_PIN = $null

$launcher = Join-Path $DataDir 'start-dashboard.ps1'
$launcherContent = @'
$ErrorActionPreference = 'Stop'
Get-Content -LiteralPath '__ENV_FILE__' | ForEach-Object {
    if ($_ -and -not $_.StartsWith('#')) {
        $parts = $_.Split('=', 2)
        if ($parts.Count -eq 2) { [Environment]::SetEnvironmentVariable($parts[0], $parts[1], 'Process') }
    }
}
Set-Location -LiteralPath '__INSTALL_DIR__'
& '__NODE_PATH__' '__SERVER_PATH__'
exit $LASTEXITCODE
'@
$launcherContent = $launcherContent.Replace('__ENV_FILE__', $EnvFile.Replace("'", "''"))
$launcherContent = $launcherContent.Replace('__INSTALL_DIR__', $InstallDir.Replace("'", "''"))
$launcherContent = $launcherContent.Replace('__NODE_PATH__', $NodePath.Replace("'", "''"))
$launcherContent = $launcherContent.Replace('__SERVER_PATH__', (Join-Path $InstallDir 'web-server.cjs').Replace("'", "''"))
$launcherContent | Set-Content -LiteralPath $launcher -Encoding UTF8

$aclTargets = @($DataDir, $EnvFile, $AuthFile, $StateDir, $VaultDir, $launcher) | Where-Object { Test-Path -LiteralPath $_ }
foreach ($target in $aclTargets) {
    if ((Get-Item -LiteralPath $target).PSIsContainer) {
        & icacls.exe $target /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' | Out-Null
    } else {
        & icacls.exe $target /inheritance:r /grant:r '*S-1-5-18:F' '*S-1-5-32-544:F' | Out-Null
    }
}

$powerShell = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
$action = New-ScheduledTaskAction -Execute $powerShell -Argument "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$launcher`""
$trigger = New-ScheduledTaskTrigger -AtStartup
$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
$settings = New-ScheduledTaskSettingsSet -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero)
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
Start-ScheduledTask -TaskName $TaskName

Write-Step 'Dashboard task installed on port 8082.'
Write-Step 'No public firewall rule was created. The Node server binds the host interfaces, so keep inbound access blocked unless an authenticated HTTPS reverse proxy or explicit restricted firewall rule is configured.'
