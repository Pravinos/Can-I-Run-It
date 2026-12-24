param([switch]$NoBrowser, [switch]$Offline)

$ErrorActionPreference = 'Stop'
$projectPath = Split-Path -Parent $MyInvocation.MyCommand.Path
$pythonPath = Join-Path $projectPath '.venv\Scripts\python.exe'
$url = 'http://127.0.0.1:8000'
if (-not (Test-Path -LiteralPath $pythonPath)) {
    throw 'Create .venv and install requirements.txt first. See README.md.'
}
& $pythonPath --version | Out-Null
if ($LASTEXITCODE -ne 0) {
    throw 'Python in .venv could not start. If you moved the project, recreate .venv in this folder and install requirements.txt. See README.md.'
}
$portProbe = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 8000)
try {
    $portProbe.Start()
} catch {
    if (-not ($NoBrowser -or $Offline)) {
        $runningApp = $null
        try {
            $runningApp = Invoke-RestMethod -Uri "$url/api/health" -TimeoutSec 1
        } catch {}
        if ($runningApp.app -eq 'CanIRunIt') {
            Start-Process $url
            return
        }
    }
    throw 'Port 8000 is already in use. Stop the other local server and try again.'
} finally {
    $portProbe.Stop()
}
$previousOffline = $env:CANIRUNIT_OFFLINE
if ($Offline) { $env:CANIRUNIT_OFFLINE = '1' }
$browserJob = $null
Push-Location -LiteralPath $projectPath
try {
    if (-not $NoBrowser) {
        $browserJob = Start-Job -ArgumentList $url -ScriptBlock {
            param($address)
            for ($attempt = 0; $attempt -lt 30; $attempt++) {
                try {
                    $response = Invoke-RestMethod -Uri "$address/api/health" -TimeoutSec 1
                    if ($response.app -eq 'CanIRunIt') {
                        Start-Process $address
                        return
                    }
                } catch {}
                Start-Sleep -Milliseconds 500
            }
        }
    }
    $uvicornArgs = @('app.main:app', '--host', '127.0.0.1', '--port', '8000')
    $envFile = Join-Path $projectPath '.env'
    if (Test-Path -LiteralPath $envFile -PathType Leaf) {
        $uvicornArgs += @('--env-file', $envFile)
    }
    & $pythonPath -m uvicorn @uvicornArgs
    if ($LASTEXITCODE -ne 0) { throw "Can I Run It? exited with code $LASTEXITCODE." }
} finally {
    if ($browserJob) {
        Stop-Job -Job $browserJob -ErrorAction SilentlyContinue
        Remove-Job -Job $browserJob -Force -ErrorAction SilentlyContinue
    }
    $env:CANIRUNIT_OFFLINE = $previousOffline
    Pop-Location
}
