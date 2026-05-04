$ErrorActionPreference = 'Stop'

$baseUrl = 'http://localhost:3000'
$pdfPath = if ($args.Count -gt 0 -and $args[0]) { $args[0] } else { 'D:\Demo\new ocr\rohit.pdf' }

if (-not (Test-Path -LiteralPath $pdfPath)) {
  throw "PDF not found at: $pdfPath"
}

$loginBody = @{
  email    = 'sales@demo.local'
  password = 'demo1234'
} | ConvertTo-Json

$login = Invoke-RestMethod -Method Post -Uri "$baseUrl/auth/login" -ContentType 'application/json' -Body $loginBody
$token = $login.token
if (-not $token) { throw 'No token returned from /auth/login' }

Add-Type -AssemblyName System.Net.Http

$client = [System.Net.Http.HttpClient]::new()
$client.DefaultRequestHeaders.Authorization = [System.Net.Http.Headers.AuthenticationHeaderValue]::new('Bearer', $token)

$multipart = [System.Net.Http.MultipartFormDataContent]::new()
$multipart.Add([System.Net.Http.StringContent]::new(''), 'projectId')

$fs = [System.IO.File]::OpenRead($pdfPath)
$fileContent = [System.Net.Http.StreamContent]::new($fs)
$fileContent.Headers.ContentType = [System.Net.Http.Headers.MediaTypeHeaderValue]::new('application/pdf')
$multipart.Add($fileContent, 'files', [System.IO.Path]::GetFileName($pdfPath))

$resp = $client.PostAsync("$baseUrl/intake/batch", $multipart).GetAwaiter().GetResult()
$bodyText = $resp.Content.ReadAsStringAsync().GetAwaiter().GetResult()
if (-not $resp.IsSuccessStatusCode) {
  throw ("Upload failed: HTTP " + [int]$resp.StatusCode + " " + $bodyText)
}
$upload = $bodyText | ConvertFrom-Json

$fs.Dispose()
$multipart.Dispose()
$client.Dispose()

if (-not $upload.results -or $upload.results.Count -lt 1) {
  throw "Upload succeeded but no results returned: $($upload | ConvertTo-Json -Depth 10)"
}

$bookingId = $upload.results[0].bookingId
Write-Output ("Uploaded rohit.pdf → bookingId=" + $bookingId)

function Get-Booking($id) {
  return Invoke-RestMethod -Method Get -Uri "$baseUrl/bookings/$id" -Headers @{ Authorization = "Bearer $token" }
}

$deadline = (Get-Date).AddMinutes(4)
$lastOutcome = ''

while ((Get-Date) -lt $deadline) {
  Start-Sleep -Seconds 3
  $b = Get-Booking $bookingId

  $run = $b.booking.validationRun
  $docs = @($b.booking.documents)
  $completed = @($docs | Where-Object { $_.processingStatus -eq 'completed' }).Count
  $failed = @($docs | Where-Object { $_.processingStatus -eq 'failed' }).Count
  $pending = @($docs | Where-Object { $_.processingStatus -ne 'completed' -and $_.processingStatus -ne 'failed' }).Count

  $outcome = if ($run) { $run.overallOutcome } else { '' }
  if ($outcome -and $outcome -ne $lastOutcome) {
    Write-Output ("Validation outcome now: " + $outcome)
    $lastOutcome = $outcome
  }

  if ($pending -eq 0 -and $run) { break }
  Write-Output ("Docs: completed=$completed pending=$pending failed=$failed; validationRun=" + ($(if ($run) { 'yes' } else { 'no' })))
}

$final = Get-Booking $bookingId
$run = $final.booking.validationRun

Write-Output ""
Write-Output ("FINAL overallOutcome: " + ($run.overallOutcome))
Write-Output ""

foreach ($k in @('documents_check','kyc_cross_validation','final_validation')) {
  $step = @($run.steps | Where-Object { $_.key -eq $k })[0]
  if (-not $step) { continue }
  Write-Output ("=== " + $k + " (" + $step.status + ") ===")
  foreach ($m in $step.messages) { Write-Output $m }
  if ($step.ruleIds -and $step.ruleIds.Count -gt 0) {
    Write-Output ("ruleIds: " + (($step.ruleIds -join ', ')))
  }
  Write-Output ""
}

