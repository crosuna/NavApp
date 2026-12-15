# Test whether Google Places (New) returns live stall counts for Tesla Superchargers.
#
# Usage (PowerShell):
#   $env:GOOGLE_MAPS_API_KEY = "<your key>"
#   .\scripts\test-ev-charge-options.ps1
#   .\scripts\test-ev-charge-options.ps1 -Query "Tesla Supercharger Target Mission Valley San Diego"
#
# The key needs "Places API (New)" enabled and a billing account on the project.
# This makes ONE Text Search request (evChargeOptions is an Enterprise-tier field).
# The key is sent in a header, never in the URL.

param(
    [string]$Query = "Tesla Supercharger San Diego",
    [int]$MaxResults = 5
)

$key = $env:GOOGLE_MAPS_API_KEY
if ([string]::IsNullOrWhiteSpace($key)) {
    Write-Error "Set `$env:GOOGLE_MAPS_API_KEY first."
    exit 1
}

$headers = @{
    "Content-Type"     = "application/json"
    "X-Goog-Api-Key"   = $key
    "X-Goog-FieldMask" = "places.id,places.displayName,places.formattedAddress,places.evChargeOptions"
}

$body = @{
    textQuery      = $Query
    includedType   = "electric_vehicle_charging_station"
    maxResultCount = $MaxResults
} | ConvertTo-Json

try {
    $resp = Invoke-RestMethod -Method Post -Uri "https://places.googleapis.com/v1/places:searchText" -Headers $headers -Body $body
} catch {
    Write-Error "Request failed: $($_.Exception.Message)"
    if ($_.ErrorDetails.Message) { Write-Host $_.ErrorDetails.Message }
    exit 1
}

# Save the raw response (contains no key) for the record.
$outDir = Join-Path $PSScriptRoot "..\docs\test-results"
New-Item -ItemType Directory -Force $outDir | Out-Null
$outFile = Join-Path $outDir ("places-evchargeoptions-{0}.json" -f (Get-Date -Format "yyyy-MM-dd_HHmmss"))
$resp | ConvertTo-Json -Depth 10 | Out-File -Encoding utf8 $outFile

$teslaSites = 0
$teslaWithLive = 0

foreach ($p in $resp.places) {
    $name = $p.displayName.text
    $isTesla = $name -match "Tesla"
    if ($isTesla) { $teslaSites++ }

    Write-Host ""
    Write-Host "== $name" -ForegroundColor Cyan
    Write-Host "   $($p.formattedAddress)"

    if (-not $p.evChargeOptions) {
        Write-Host "   evChargeOptions: (none)" -ForegroundColor Yellow
        continue
    }

    Write-Host "   connectors: $($p.evChargeOptions.connectorCount)"
    $hasLive = $false
    foreach ($c in $p.evChargeOptions.connectorAggregation) {
        $live = ($null -ne $c.availableCount) -or ($null -ne $c.outOfServiceCount)
        if ($live) { $hasLive = $true }
        Write-Host ("   {0,-28} {1,5} kW  count={2}  available={3}  outOfService={4}  updated={5}" -f `
            $c.type, $c.maxChargeRateKw, $c.count, $c.availableCount, $c.outOfServiceCount, $c.availabilityLastUpdateTime)
    }
    if ($isTesla -and $hasLive) { $teslaWithLive++ }
}

Write-Host ""
Write-Host "Raw response saved to: $outFile"
Write-Host ""
if ($teslaSites -eq 0) {
    Write-Host "RESULT: no Tesla sites in results - try a more specific -Query." -ForegroundColor Yellow
} elseif ($teslaWithLive -gt 0) {
    Write-Host "RESULT: CONFIRMED - $teslaWithLive of $teslaSites Tesla sites returned live availableCount/outOfServiceCount." -ForegroundColor Green
} else {
    Write-Host "RESULT: NOT AVAILABLE - $teslaSites Tesla sites returned, none with live counts." -ForegroundColor Red
}
