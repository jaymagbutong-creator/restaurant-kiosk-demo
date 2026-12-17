# Read-only structural validation of the Byte Bistro local order store.
# Run from the project root: .\database\validate-order-store.ps1

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$storePath = Join-Path $projectRoot 'backend\data\orders.json'

if (-not (Test-Path -LiteralPath $storePath -PathType Leaf)) {
    throw "Order store not found: $storePath"
}

try {
    $store = Get-Content -LiteralPath $storePath -Raw | ConvertFrom-Json
} catch {
    throw "Order store is not valid JSON: $($_.Exception.Message)"
}

if ($null -eq $store -or $store -is [System.Array]) {
    throw 'Order store root must be a JSON object.'
}

$required = @('version', 'next_order_number', 'orders', 'payments', 'idempotency')
foreach ($property in $required) {
    if ($null -eq $store.PSObject.Properties[$property]) {
        throw "Required top-level property is missing: $property"
    }
}

if ($store.orders -isnot [System.Array]) { throw 'orders must be an array.' }
if ($store.payments -isnot [System.Array]) { throw 'payments must be an array.' }
if ($store.idempotency -isnot [System.Array]) { throw 'idempotency must be an array.' }

Write-Host 'PASS: JSON is valid.'
Write-Host "Store version: $($store.version)"
Write-Host "Next order number counter: $($store.next_order_number)"
Write-Host "Orders: $($store.orders.Count)"
Write-Host "Payments: $($store.payments.Count)"
Write-Host "Idempotency entries: $($store.idempotency.Count)"
Write-Host 'Read-only check complete. No files were changed.'
