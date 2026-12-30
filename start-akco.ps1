# AKCO launcher for Windows (PowerShell 5.1+).
# Starts the local Agent Core (if installed) and the visual prototype, then opens the browser.
# Usage:  powershell -NoProfile -ExecutionPolicy Bypass -File C:\Users\gadir\akco-assistant\start-akco.ps1
# Close this window or press Ctrl+C to stop the servers started by this script.

$ErrorActionPreference = 'Stop'

$root      = Split-Path -Parent $MyInvocation.MyCommand.Path
$frontend  = Join-Path $root 'frontend'
$backend   = Join-Path $root 'backend'
$py        = Join-Path $backend '.venv\Scripts\python.exe'
$uiUrl     = 'http://127.0.0.1:5173/'
$apiUrl    = 'http://127.0.0.1:8000'
$ollamaUrl = 'http://127.0.0.1:11434'
$logs      = Join-Path $root 'logs'
New-Item -ItemType Directory -Force -Path $logs | Out-Null

function Test-Url([string]$url) {
  try {
    $r = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 2
    return ($r.StatusCode -eq 200)
  } catch { return $false }
}

# --- Already running? Just open the browser. --------------------------------
if (Test-Url $uiUrl) {
  Write-Host "AKCO is already running: $uiUrl"
  Start-Process $uiUrl
  exit 0
}

$startedBackend = $null
$startedOllama  = $null

try {
  # --- Ollama (local free LLM, optional) ------------------------------------
  if (-not $env:AKCO_VENDOR) {
    if (-not (Test-Url "$ollamaUrl/api/tags")) {
      $ollamaExe = Join-Path $env:LOCALAPPDATA 'Programs\Ollama\ollama.exe'
      if (-not (Test-Path $ollamaExe)) {
        $cmd = Get-Command ollama -ErrorAction SilentlyContinue
        if ($cmd) { $ollamaExe = $cmd.Source }
      }
      if (Test-Path $ollamaExe) {
        Write-Host 'Starting Ollama (local model server)...'
        $startedOllama = Start-Process -FilePath $ollamaExe -ArgumentList @('serve') -WindowStyle Hidden -PassThru `
          -RedirectStandardOutput (Join-Path $logs 'ollama.out.log') `
          -RedirectStandardError  (Join-Path $logs 'ollama.err.log')
        for ($i = 0; $i -lt 20; $i++) {
          Start-Sleep -Milliseconds 500
          if (Test-Url "$ollamaUrl/api/tags") { break }
        }
      }
    }
    if (Test-Url "$ollamaUrl/api/tags") {
      $env:AKCO_VENDOR = 'ollama'
      try {
        $tags = (Invoke-RestMethod -Uri "$ollamaUrl/api/tags" -TimeoutSec 3).models
        if ($env:AKCO_MODEL) {
          $chosen = $tags | Where-Object { $_.name -eq $env:AKCO_MODEL } | Select-Object -First 1
        } else {
          $chosen = $tags | Where-Object { $_.name -like 'llama3.2*' } | Select-Object -First 1
          if (-not $chosen) { $chosen = $tags | Select-Object -First 1 }
        }
        if ($chosen) {
          $env:AKCO_MODEL = $chosen.name
        } else {
          Write-Host 'Ollama is running, but no model is installed. Run: ollama pull llama3.2'
        }
      } catch { }
    }
  }

  # --- Agent Core (FastAPI backend, optional) --------------------------------
  if ((Test-Path $py) -and -not (Test-Url "$apiUrl/health")) {
    Write-Host 'Starting AKCO Agent Core on http://127.0.0.1:8000 ...'
    $startedBackend = Start-Process -FilePath $py `
      -ArgumentList @('-u', '-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', '8000') `
      -WorkingDirectory $backend -WindowStyle Hidden -PassThru `
      -RedirectStandardOutput (Join-Path $logs 'uvicorn.out.log') `
      -RedirectStandardError  (Join-Path $logs 'uvicorn.err.log')
    for ($i = 0; $i -lt 20; $i++) {
      Start-Sleep -Milliseconds 500
      if (Test-Url "$apiUrl/health") { break }
    }
    if (Test-Url "$apiUrl/health") {
      Write-Host "Agent Core is up ($apiUrl/docs). LLM provider: $($env:AKCO_VENDOR), model: $($env:AKCO_MODEL)"
    } else {
      Write-Host "Agent Core did not start - see $logs\uvicorn.err.log (the visual prototype still works)."
    }
  }

  # --- Visual prototype (Vite dev server, opens the browser) -----------------
  Push-Location $frontend
  try {
    if (-not (Test-Path (Join-Path $frontend 'node_modules'))) {
      Write-Host 'Installing frontend dependencies (npm install)...'
      npm install
    }
    Write-Host "Opening AKCO visual prototype: $uiUrl"
    if (Test-Url "$apiUrl/health") {
      Write-Host 'The UI auto-connects to the Agent Core; text chat, settings and the permission card are live.'
    } else {
      Write-Host 'Agent Core is not running: the UI stays in demo mode until it is available.'
    }
    Write-Host 'Press Ctrl+C to stop.'
    npm run dev -- --open
  } finally {
    Pop-Location
  }
} finally {
  if ($startedBackend -and -not $startedBackend.HasExited) {
    Stop-Process -Id $startedBackend.Id -Force -ErrorAction SilentlyContinue
  }
  if ($startedOllama -and -not $startedOllama.HasExited) {
    Stop-Process -Id $startedOllama.Id -Force -ErrorAction SilentlyContinue
  }
}
