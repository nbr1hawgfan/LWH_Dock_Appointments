<#
  ArcBest Dock Appointments (Supabase) -> TLand (APP02)

  Pulls loads changed since the last run, the full event timeline (new events only),
  ArcBest shipment lines and locations, loads them into the *_Stage tables and runs
  dbo.usp_ApptSync_Merge. Standalone: does not touch Sync-TLand.ps1.

  Run:   Run-ApptSync.cmd            (double-click; normal catch-up)
         Run-FullResync.cmd          (re-sends everything; safe any time)
  Files: config.json (settings), state.json (where the last run left off), logs\ApptSync_yyyyMM.log
#>
param([switch]$Full)

$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$logDir = Join-Path $here 'logs'
if (-not (Test-Path $logDir)) { New-Item -ItemType Directory -Path $logDir | Out-Null }
$logFile = Join-Path $logDir ('ApptSync_{0:yyyyMM}.log' -f (Get-Date))
function Write-Log([string]$msg) {
    $line = '{0:yyyy-MM-dd HH:mm:ss}  {1}' -f (Get-Date), $msg
    Add-Content -Path $logFile -Value $line
    Write-Host $line
}

# Tells Supabase how the run went. If no good run is reported for an hour, Supabase emails an alert
# (and one more when it recovers). Best effort: a failure here never stops the sync.
function Send-Report([bool]$ok, [string]$msg) {
    try {
        if (-not $script:cfg) { return }
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        Add-Type -AssemblyName System.Web.Extensions
        $ser = New-Object System.Web.Script.Serialization.JavaScriptSerializer
        $wc = New-Object System.Net.WebClient
        $wc.Encoding = [System.Text.Encoding]::UTF8
        $wc.Headers.Add('apikey', $script:cfg.SupabaseKey)
        $wc.Headers.Add('Authorization', 'Bearer ' + $script:cfg.SupabaseKey)
        $wc.Headers.Add('Content-Type', 'application/json')
        $body = $ser.Serialize(@{ p_key = $script:cfg.ExportKey; p_ok = $ok; p_msg = $msg })
        [void]$wc.UploadString(($script:cfg.SupabaseUrl.TrimEnd('/') + '/rest/v1/rpc/appt_export_report'), 'POST', $body)
    } catch { Write-Log ('(could not report status to Supabase: ' + $_.Exception.Message + ')') }
}

$cfg = $null
try {
    # ---------- settings ----------
    $cfgPath = Join-Path $here 'config.json'
    if (-not (Test-Path $cfgPath)) { throw "config.json not found in $here. Copy config.sample.json to config.json and fill it in." }
    $cfg = Get-Content $cfgPath -Raw | ConvertFrom-Json
    if (-not $cfg.ExportKey -or $cfg.ExportKey -like '*PASTE*') { throw 'ExportKey is missing in config.json.' }

    $statePath = Join-Path $here 'state.json'
    $state = $null
    if (-not $Full -and (Test-Path $statePath)) { $state = Get-Content $statePath -Raw | ConvertFrom-Json }
    if ($state) {
        # re-ask for the last 10 minutes as well: the merge is idempotent, so overlap is harmless and nothing slips through
        $since = ([datetimeoffset]::Parse($state.Since)).AddMinutes(-10).ToString('o')
        $histAfter = [int64]$state.HistAfter
    } else {
        $since = '2000-01-01T00:00:00Z'; $histAfter = 0
        Write-Log 'Full sync (no state.json or -Full).'
    }

    # ---------- pull from Supabase ----------
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    Add-Type -AssemblyName System.Web.Extensions
    $json = New-Object System.Web.Script.Serialization.JavaScriptSerializer
    $json.MaxJsonLength = [int]::MaxValue

    function Invoke-Export([string]$sinceIso, [int64]$after) {
        $wc = New-Object System.Net.WebClient
        $wc.Encoding = [System.Text.Encoding]::UTF8
        $wc.Headers.Add('apikey', $cfg.SupabaseKey)
        $wc.Headers.Add('Authorization', 'Bearer ' + $cfg.SupabaseKey)
        $wc.Headers.Add('Content-Type', 'application/json')
        $body = $json.Serialize(@{ p_key = $cfg.ExportKey; p_since = $sinceIso; p_hist_after = $after })
        $raw = $wc.UploadString(($cfg.SupabaseUrl.TrimEnd('/') + '/rest/v1/rpc/appt_export'), 'POST', $body)
        $r = $json.DeserializeObject($raw)
        if (-not $r['ok']) { throw ('Supabase export refused: ' + $r['error'] + ' ' + $r['message']) }
        return $r
    }

    $r = Invoke-Export $since $histAfter
    $serverNow = $r['server_now']
    $appts = @($r['appointments']); $sites = @($r['sites']); $ships = @($r['shipments'])
    $hist = New-Object System.Collections.ArrayList
    [void]$hist.AddRange(@($r['history']))
    $guard = 0
    while ($r['history_more'] -and $guard -lt 50) {
        $histAfter2 = [int64]($hist[$hist.Count - 1]['id'])
        $r = Invoke-Export '2999-01-01T00:00:00Z' $histAfter2   # history only
        [void]$hist.AddRange(@($r['history']))
        $guard++
    }

    # ---------- build tables ----------
    function New-Table([string]$name, [array]$cols) {
        $t = New-Object System.Data.DataTable $name
        foreach ($c in $cols) { [void]$t.Columns.Add($c[0], [type]$c[1]) }
        # the comma keeps PowerShell from unrolling the (empty) table into nothing on the way out
        return ,$t
    }
    function V($v, [string]$kind) {
        if ($null -eq $v -or ($v -is [string] -and $v -eq '')) { return [DBNull]::Value }
        switch ($kind) {
            'dt'   { return [datetime]::ParseExact([string]$v, 'yyyy-MM-dd HH:mm:ss', [Globalization.CultureInfo]::InvariantCulture) }
            'date' { return [datetime]::ParseExact(([string]$v).Substring(0, 10), 'yyyy-MM-dd', [Globalization.CultureInfo]::InvariantCulture) }
            'int'  { return [int]$v }
            'long' { return [int64]$v }
            'dec'  { return [decimal]$v }
            'bit'  { return [bool]$v }
            default { return [string]$v }
        }
    }

    $tSites = New-Table 'ApptSites_Stage' @(@('SiteId','int'),@('Code','string'),@('ShortName','string'),@('SiteName','string'),@('Address','string'),
        @('Active','bool'),@('DoorsIn','string'),@('DoorsOut','string'),@('DailyMaxIn','int'),@('DailyMaxOut','int'),@('IntervalMin','int'))
    foreach ($s in $sites) {
        [void]$tSites.Rows.Add((V $s['id'] 'int'), (V $s['code']), (V $s['short_name']), (V $s['site_name']), (V $s['address']), (V $s['active'] 'bit'),
            (V $s['doors_in']), (V $s['doors_out']), (V $s['daily_max_in'] 'int'), (V $s['daily_max_out'] 'int'), (V $s['interval_min'] 'int'))
    }

    $tAppt = New-Table 'ApptAppointments_Stage' @(@('ApptId','long'),@('SiteId','int'),@('ConfNo','string'),@('Direction','string'),@('ApptStart','datetime'),
        @('SlotMinutes','int'),@('Status','string'),@('CarrierName','string'),@('ActualCarrier','string'),@('Scac','string'),@('RefNo','string'),@('RefNorm','string'),
        @('TrailerType','string'),@('TrailerNo','string'),@('SealNo','string'),@('Door','string'),@('BookedBy','string'),@('Notes','string'),@('TeamNotes','string'),
        @('CreatedAt','datetime'),@('ArrivedAt','datetime'),@('AtDoorAt','datetime'),@('DoneAt','datetime'),@('CancelledAt','datetime'),@('CancelReason','string'),
        @('RescheduleCount','int'),@('PhotoCount','int'),@('HasDamage','bool'),@('UpdatedAt','datetime'))
    foreach ($a in $appts) {
        [void]$tAppt.Rows.Add((V $a['id'] 'long'), (V $a['site_id'] 'int'), (V $a['conf_no']), (V $a['direction']), (V $a['start_local'] 'dt'),
            (V $a['slot_minutes'] 'int'), (V $a['status']), (V $a['carrier_name']), (V $a['actual_carrier']), (V $a['scac']), (V $a['ref_no']), (V $a['ref_norm']),
            (V $a['trailer_type']), (V $a['trailer_no']), (V $a['seal_no']), (V $a['door']), (V $a['booked_by']), (V $a['notes']), (V $a['team_notes']),
            (V $a['created_local'] 'dt'), (V $a['arrived_local'] 'dt'), (V $a['at_door_local'] 'dt'), (V $a['done_local'] 'dt'), (V $a['cancelled_local'] 'dt'),
            (V $a['cancel_reason']), (V $a['reschedule_count'] 'int'), (V $a['photo_count'] 'int'), (V $a['damage'] 'bit'), (V $a['updated_local'] 'dt'))
    }

    $tHist = New-Table 'ApptHistory_Stage' @(@('HistId','long'),@('ApptId','long'),@('Action','string'),@('Actor','string'),@('EventAt','datetime'),@('Detail','string'))
    foreach ($h in $hist) {
        [void]$tHist.Rows.Add((V $h['id'] 'long'), (V $h['appt_id'] 'long'), (V $h['action']), (V $h['actor']), (V $h['at_local'] 'dt'), (V $h['detail']))
    }

    $tShip = New-Table 'ApptShipments_Stage' @(@('ShipId','long'),@('RefNo','string'),@('RefNorm','string'),@('ShipDate','datetime'),@('TrailerNo','string'),
        @('Origin','string'),@('Model','string'),@('Qty','decimal'),@('UploadedAt','datetime'),@('FileName','string'))
    foreach ($x in $ships) {
        [void]$tShip.Rows.Add((V $x['id'] 'long'), (V $x['ref_no']), (V $x['ref_norm']), (V $x['ship_date'] 'date'), (V $x['ext_ref']),
            (V $x['origin']), (V $x['model']), (V $x['qty'] 'dec'), (V $x['uploaded_local'] 'dt'), (V $x['file_name']))
    }

    # ---------- load into TLand ----------
    $cs = 'Server={0};Database={1};Integrated Security=True;Application Name=ApptSync;Connect Timeout=30' -f $cfg.SqlServer, $cfg.Database
    $conn = New-Object System.Data.SqlClient.SqlConnection $cs
    $conn.Open()
    try {
        $cmd = $conn.CreateCommand()
        $cmd.CommandText = 'TRUNCATE TABLE dbo.ApptSites_Stage; TRUNCATE TABLE dbo.ApptAppointments_Stage; TRUNCATE TABLE dbo.ApptHistory_Stage; TRUNCATE TABLE dbo.ApptShipments_Stage;'
        [void]$cmd.ExecuteNonQuery()
        foreach ($t in @($tSites, $tAppt, $tHist, $tShip)) {
            if ($t.Rows.Count -eq 0) { continue }
            $bc = New-Object System.Data.SqlClient.SqlBulkCopy $conn
            $bc.DestinationTableName = 'dbo.' + $t.TableName
            $bc.BulkCopyTimeout = 120
            foreach ($c in $t.Columns) { [void]$bc.ColumnMappings.Add($c.ColumnName, $c.ColumnName) }
            $bc.WriteToServer($t)
            $bc.Close()
        }
        $cmd = $conn.CreateCommand()
        $cmd.CommandText = 'EXEC dbo.usp_ApptSync_Merge @ShipmentsFull = 1'
        $cmd.CommandTimeout = 120
        $rd = $cmd.ExecuteReader()
        $totals = ''
        if ($rd.Read()) { $totals = 'TLand now has {0} loads, {1} events, {2} shipment lines.' -f $rd['Loads'], $rd['Events'], $rd['ShipmentLines'] }
        $rd.Close()
    } finally { $conn.Close() }

    # ---------- remember where we left off ----------
    $newAfter = if ($hist.Count) { [int64]($hist[$hist.Count - 1]['id']) } else { $histAfter }
    (@{ Since = $serverNow; HistAfter = $newAfter; LastRun = (Get-Date).ToString('s') } | ConvertTo-Json) | Set-Content -Path $statePath -Encoding UTF8

    $okMsg = 'loads changed {0}, new events {1}, shipment lines {2}, locations {3}.  {4}' -f $tAppt.Rows.Count, $tHist.Rows.Count, $tShip.Rows.Count, $tSites.Rows.Count, $totals
    Write-Log ('OK  ' + $okMsg)
    Send-Report $true $okMsg

    # keep 6 months of logs
    Get-ChildItem $logDir -Filter 'ApptSync_*.log' | Where-Object { $_.LastWriteTime -lt (Get-Date).AddMonths(-6) } | Remove-Item -ErrorAction SilentlyContinue
    exit 0
}
catch {
    $msg = $_.Exception.Message
    if ($_.Exception.InnerException) { $msg += ' | ' + $_.Exception.InnerException.Message }
    # where it broke (line number + the line itself), so a failure can be fixed from the log or the Supabase status alone
    if ($_.InvocationInfo -and $_.InvocationInfo.ScriptLineNumber) { $msg += ' [line ' + $_.InvocationInfo.ScriptLineNumber + ': ' + ($_.InvocationInfo.Line -replace '^\s+', '').Substring(0, [Math]::Min(120, ($_.InvocationInfo.Line -replace '^\s+', '').Length)) + ']' }
    Write-Log ('FAILED  ' + $msg)
    Send-Report $false $msg
    exit 1
}
