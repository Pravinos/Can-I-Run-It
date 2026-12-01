$ErrorActionPreference = 'Stop'
$projectPath = Split-Path -Parent $PSScriptRoot
$compiler = Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path -LiteralPath $compiler -PathType Leaf)) {
    throw 'The Windows .NET Framework 4.x C# compiler is required to build the launcher.'
}

$source = Join-Path $PSScriptRoot 'WindowsLauncher.cs'
$icon = Join-Path $PSScriptRoot 'CanIRunIt.ico'
$output = Join-Path $projectPath 'CanIRunIt.exe'
& $compiler /nologo /target:exe /platform:anycpu "/win32icon:$icon" "/out:$output" $source
if ($LASTEXITCODE -ne 0) { throw "Launcher build failed with exit code $LASTEXITCODE." }
Write-Output "Built $output"
