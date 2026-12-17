<#
.SYNOPSIS
    Start all Byte Bistro services: Kong (Docker), Backend (Node), Frontend (Vite).
.DESCRIPTION
    Checks if each service is already healthy; if not, starts it.
    Waits for readiness with timeouts.
#>

$ErrorActionPreference = 'Stop'
$ProjectRoot = "C:\Users\jayma\Documents\2 project"
$KongCompose = "$ProjectRoot\kong\docker-compose.kong.yml"
$BackendDir = "$ProjectRoot\backend"
$FrontendDir = "$ProjectRoot\frontend"
$InventoryDir = "$ProjectRoot\inventory-service"

function Test-PortOpen($port, $computerName = 'localhost') {
    try {
        $tcp = New-Object System.Net.Sockets.TcpClient
        $result = $tcp.BeginConnect($computerName, $port, $null, $null)
        $success = $result.AsyncWaitHandle.WaitOne(500)
        $tcp.Close()
        return $success
    } catch { return $false }
}

function Test-HttpHealth($url, $timeoutSec = 5) {
    try {
        $resp = Invoke-WebRequest -Uri $url -Method Get -UseBasicParsing -TimeoutSec $timeoutSec
        return $resp.StatusCode -eq 200
    } catch { return $false }
}

function Wait-ForHealth($name, $healthUrl, $port, $timeoutSec = 60) {
    Write-Host "Waiting for $name (port $port) to become healthy..."
    $start = Get-Date
    while ( ((Get-Date) - $start).TotalSeconds -lt $TimeoutSec ) {
        if (Test-PortOpen $port) {
            if (Test-HttpHealth $healthUrl) {
                Write-Host "  $name is healthy."
                return $true
            }
        }
        Start-Sleep -Seconds 2
    }
    Write-Error "Timeout: $name did not become healthy within $timeoutSec seconds."
    return $false
}

function Wait-ForDocker {
    param(
        [int]$TimeoutSec = 120,
        [int]$IntervalSec = 3
    )
    Write-Host "Waiting for Docker daemon to become available..."
    $start = Get-Date
    while ( ((Get-Date) - $start).TotalSeconds -lt $TimeoutSec ) {
        # `docker info` exits 0 only when the daemon is ready
        docker info >$null 2>&1
        if ($LASTEXITCODE -eq 0) {
            Write-Host "  Docker daemon is ready."
            return $true
        }
        Start-Sleep -Seconds $IntervalSec
    }
    Write-Error "Timeout: Docker daemon did not become available within $TimeoutSec seconds."
    return $false
}

# 1. Ensure Docker is ready before using docker compose
Write-Host "=== Docker Desktop ==="
if (-not (Wait-ForDocker)) { exit 1 }

# 2. Inventory Service (must be up before Backend)
Write-Host "=== Inventory Service (Node) ==="
if (Test-PortOpen 3001 -and (Test-HttpHealth "http://localhost:3001/health")) {
    Write-Host "Inventory Service already healthy on port 3001."
} else {
    Write-Host "Starting Inventory Service..."
    $proc = Start-Process -FilePath "cmd.exe" -ArgumentList "/c npm run dev" -WorkingDirectory $InventoryDir -PassThru
    if (-not (Wait-ForHealth "Inventory Service" "http://localhost:3001/health" 3001)) { exit 1 }
}

# 3. Backend (must be up before Kong health check)
Write-Host "=== Backend (Node) ==="
if (Test-PortOpen 3000 -and (Test-HttpHealth "http://localhost:3000/api/health")) {
    Write-Host "Backend already healthy on port 3000."
} else {
    Write-Host "Starting backend..."
    $proc = Start-Process -FilePath "cmd.exe" -ArgumentList "/c npm run dev" -WorkingDirectory $BackendDir -PassThru
    if (-not (Wait-ForHealth "Backend" "http://localhost:3000/api/health" 3000)) { exit 1 }
}

# 4. Kong
Write-Host "=== Kong (Docker) ==="
$containerName = "byte-bistro-kong"
$containerStatus = docker ps -a --filter "name=$containerName" --format "{{.Status}}"
if ($containerStatus -and $containerStatus -like "Up*") {
    # Container is running, check health
    if (Test-PortOpen 8000 -and (Test-HttpHealth "http://localhost:8000/api/health")) {
        Write-Host "Kong already healthy on port 8000."
    } else {
        Write-Host "Kong container is running but not healthy. Restarting..."
        docker restart $containerName
        if (-not (Wait-ForHealth "Kong" "http://localhost:8000/api/health" 8000)) { exit 1 }
    }
} elseif ($containerStatus) {
    # Container exists but not running (e.g., Exited)
    Write-Host "Kong container exists but is stopped. Starting it..."
    docker start $containerName
    if (-not (Wait-ForHealth "Kong" "http://localhost:8000/api/health" 8000)) { exit 1 }
} else {
    # Container does not exist, create via compose
    Write-Host "Starting Kong via docker compose..."
    docker compose -f $KongCompose up -d
    if (-not (Wait-ForHealth "Kong" "http://localhost:8000/api/health" 8000)) { exit 1 }
}

# 5. Frontend (Vite) - ensure LAN accessible
Write-Host "=== Frontend (Vite) ==="
if (Test-PortOpen 5173) {
    Write-Host "Frontend already listening on port 5173."
} else {
    Write-Host "Starting frontend..."
    $proc = Start-Process -FilePath "cmd.exe" -ArgumentList "/c npm run dev -- --host 0.0.0.0" -WorkingDirectory $FrontendDir -PassThru
    # Vite health: just check port
    if (-not (Wait-ForHealth "Frontend" "http://localhost:5173" 5173 30)) { exit 1 }
}

# 6. Open frontend in default browser
Write-Host "Opening frontend..."
Start-Process "http://localhost:5173/"

Write-Host "`nAll services started and healthy."
Write-Host "Kong:              http://localhost:8000"
Write-Host "Backend:           http://localhost:3000"
Write-Host "Inventory Service: http://localhost:3001"
Write-Host "Frontend:          http://localhost:5173"
Write-Host "Press any key to close this window..."
$null = $Host.UI.RawUI.ReadKey("NoEcho,IncludeKeyDown")