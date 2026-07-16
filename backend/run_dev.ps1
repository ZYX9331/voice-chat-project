param(
    [switch]$Reload
)

$ErrorActionPreference = "Stop"
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $scriptDir

function Get-SystemPythonCommand {
    $py = Get-Command py -ErrorAction SilentlyContinue
    if ($py) {
        return [pscustomobject]@{
            Exe  = $py.Source
            Args = @("-3")
        }
    }

    $python = Get-Command python -ErrorAction SilentlyContinue
    if ($python) {
        return [pscustomobject]@{
            Exe  = $python.Source
            Args = @()
        }
    }

    $python3 = Get-Command python3 -ErrorAction SilentlyContinue
    if ($python3) {
        return [pscustomobject]@{
            Exe  = $python3.Source
            Args = @()
        }
    }

    throw "Neither 'py' nor 'python' was found in PATH."
}

function Test-PythonExecutable {
    param([string]$PythonExe)

    if (-not (Test-Path $PythonExe)) {
        return $false
    }

    try {
        & $PythonExe -c "import sys; print(sys.executable)" *> $null
        return $LASTEXITCODE -eq 0
    } catch {
        return $false
    }
}

function Ensure-Venv {
    $venvDir = Join-Path $scriptDir "venv"
    $venvPython = Join-Path $venvDir "Scripts\python.exe"
    $systemPython = Get-SystemPythonCommand

    if (-not (Test-PythonExecutable $venvPython)) {
        Write-Host "Preparing backend virtual environment..." -ForegroundColor Yellow
        $venvArgs = @("-m", "venv")
        if (Test-Path $venvDir) {
            $venvArgs += "--upgrade"
        }
        $venvArgs += $venvDir
        $systemPythonArgs = @()
        if ($systemPython.Args) {
            $systemPythonArgs += $systemPython.Args
        }
        $createVenvArgs = @()
        $createVenvArgs += $systemPythonArgs
        $createVenvArgs += $venvArgs

        & $systemPython.Exe @createVenvArgs
        if ($LASTEXITCODE -ne 0) {
            throw "Failed to create or repair the virtual environment."
        }
    }

    if (-not (Test-PythonExecutable $venvPython)) {
        throw "Virtual environment is still unavailable after repair."
    }

    return $venvPython
}

function Test-BackendDependencies {
    param([string]$PythonExe)

    try {
        & $PythonExe -c "import fastapi, uvicorn, httpx, multipart, websockets, sse_starlette" *> $null
        return $LASTEXITCODE -eq 0
    } catch {
        return $false
    }
}

function Install-BackendDependencies {
    param([string]$PythonExe)

    $requirementsFile = Join-Path $scriptDir "requirements.txt"
    if (-not (Test-Path $requirementsFile)) {
        throw "Missing requirements file: $requirementsFile"
    }

    Write-Host "Installing backend dependencies..." -ForegroundColor Cyan
    & $PythonExe -m pip install --no-cache-dir -r $requirementsFile
    if ($LASTEXITCODE -eq 0) {
        return
    }

    Write-Host "Default package index failed. Retrying with official PyPI..." -ForegroundColor Yellow
    & $PythonExe -m pip install --no-cache-dir -r $requirementsFile -i https://pypi.org/simple --trusted-host pypi.org --trusted-host files.pythonhosted.org
    if ($LASTEXITCODE -ne 0) {
        throw "Failed to install backend dependencies from both the default index and PyPI."
    }
}

function Normalize-EnvValue {
    param([string]$Value)

    $normalized = ""
    if ($null -ne $Value) {
        $normalized = $Value.Trim()
    }
    if ($normalized.Length -ge 2) {
        $startsWithDouble = $normalized.StartsWith('"')
        $endsWithDouble = $normalized.EndsWith('"')
        $startsWithSingle = $normalized.StartsWith("'")
        $endsWithSingle = $normalized.EndsWith("'")
        if (($startsWithDouble -and $endsWithDouble) -or ($startsWithSingle -and $endsWithSingle)) {
            $normalized = $normalized.Substring(1, $normalized.Length - 2)
        }
    }
    return $normalized
}

function Set-EnvIfMissing {
    param(
        [string]$Name,
        [string]$Value
    )

    if ([string]::IsNullOrWhiteSpace($Name)) {
        return
    }

    $current = [Environment]::GetEnvironmentVariable($Name, "Process")
    if (-not [string]::IsNullOrWhiteSpace($current)) {
        return
    }

    Set-Item -Path "Env:$Name" -Value $Value
}

function Import-EnvFile {
    param([string]$EnvFile)

    if (-not (Test-Path $EnvFile)) {
        return $false
    }

    Write-Host "Loading environment variables from $EnvFile" -ForegroundColor Cyan

    $loadedFromFile = @{}

    foreach ($line in Get-Content $EnvFile) {
        $trimmed = $line.Trim()
        if (-not $trimmed) {
            continue
        }
        if ($trimmed.StartsWith("#")) {
            continue
        }

        $name = $null
        $value = $null

        if ($trimmed -match '^\$env:([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$') {
            $name = $matches[1]
            $value = $matches[2]
        } elseif ($trimmed -match '^export\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$') {
            $name = $matches[1]
            $value = $matches[2]
        } elseif ($trimmed -match '^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$') {
            $name = $matches[1]
            $value = $matches[2]
        }

        if ($name) {
            $normalizedValue = Normalize-EnvValue $value
            if ($loadedFromFile.ContainsKey($name)) {
                Set-Item -Path "Env:$name" -Value $normalizedValue
            } else {
                Set-EnvIfMissing -Name $name -Value $normalizedValue
                $loadedFromFile[$name] = $true
            }
        }
    }

    return $true
}

function Resolve-FfmpegBinary {
    $current = Normalize-EnvValue $env:FFMPEG_BIN
    if ($current) {
        if (Test-Path $current) {
            return (Resolve-Path $current).Path
        }

        $cmd = Get-Command $current -ErrorAction SilentlyContinue
        if ($cmd) {
            return $cmd.Source
        }
    }

    $cmd = Get-Command ffmpeg -ErrorAction SilentlyContinue
    if ($cmd) {
        return $cmd.Source
    }

    $candidates = New-Object System.Collections.Generic.List[string]
    $localAppData = [Environment]::GetFolderPath("LocalApplicationData")
    if ($localAppData) {
        $wingetDir = Join-Path $localAppData "Microsoft\WinGet\Packages"
        if (Test-Path $wingetDir) {
            $candidate = Get-ChildItem -Path $wingetDir -Recurse -File -Filter "ffmpeg.exe" -ErrorAction SilentlyContinue |
                Where-Object { $_.FullName -match "\\Gyan\.FFmpeg.*\\ffmpeg-.*\\bin\\ffmpeg\.exe$" } |
                Select-Object -First 1
            if ($candidate) {
                return $candidate.FullName
            }
        }
    }

    $candidates.Add("C:\ffmpeg\bin\ffmpeg.exe")
    $candidates.Add("C:\Program Files\ffmpeg\bin\ffmpeg.exe")
    $candidates.Add("C:\Program Files (x86)\ffmpeg\bin\ffmpeg.exe")

    foreach ($candidate in $candidates) {
        if (Test-Path $candidate) {
            return (Resolve-Path $candidate).Path
        }
    }

    return $null
}

$venvPython = Ensure-Venv

if (-not (Test-BackendDependencies $venvPython)) {
    Install-BackendDependencies $venvPython
}

Import-EnvFile (Join-Path $scriptDir ".env") | Out-Null

$resolvedFfmpeg = Resolve-FfmpegBinary
if ($resolvedFfmpeg) {
    Set-Item -Path "Env:FFMPEG_BIN" -Value $resolvedFfmpeg
    Write-Host "Resolved ffmpeg: $resolvedFfmpeg" -ForegroundColor Green
} else {
    Write-Warning "ffmpeg was not found automatically. Audio transcription will fail until FFMPEG_BIN or PATH is configured."
}

$backendHost = "127.0.0.1"
$backendPort = "8001"

$useReload = $Reload.IsPresent -or (
    (Normalize-EnvValue $env:BACKEND_RELOAD) -match '^(1|true|yes|on)$'
)

Write-Host "Starting backend:" -ForegroundColor Cyan
Write-Host "  python: $venvPython"
Write-Host "  host:   $backendHost"
Write-Host "  port:   $backendPort"
$reloadLabel = if ($useReload) { "on" } else { "off" }
Write-Host "  reload: $reloadLabel"

$uvicornArgs = @("-m", "uvicorn", "app.main:app", "--host", $backendHost, "--port", $backendPort, "--env-file", ".env")
if ($useReload) {
    $uvicornArgs += "--reload"
}

& $venvPython @uvicornArgs
