$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$r = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($env:COMPANIO_UIA_REQUEST)) | ConvertFrom-Json
$protected = '(?i)\b(password|passcode|pin|otp|secret|credential|recovery phrase|seed phrase|api[ _-]?key|access token|credit card|card number|cvv|banking|sign in|log in|checkout|payment)\b'
$danger = '(?i)\b(delete|erase|wipe|uninstall|reset|purchase|buy|pay|transfer money|authorize|grant permission|allow access|install|execute|run command|send money)\b'
function Emit($data) { ConvertTo-Json -InputObject $data -Compress -Depth 7 }
function Target {
  $matches = @(Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -ceq $r.window })
  if ($matches.Count -gt 1) { throw 'Exact window title not found or ambiguous. List open windows and try again.' }
  if ($matches.Count -eq 1) {
    $p = $matches[0]
    $found = @{ id = $p.Id; handle = [string]$p.MainWindowHandle.ToInt64(); windowTitle = $p.MainWindowTitle; processName = $p.ProcessName }
  } else { $found = $null }
  # Store apps (Calculator, Settings) share one frame process, which reports only one of their windows.
  if ($null -eq $found -or $found.processName -eq 'ApplicationFrameHost') {
    $isFrame = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ClassNameProperty, 'ApplicationFrameWindow')
    $frames = @([System.Windows.Automation.AutomationElement]::RootElement.FindAll([System.Windows.Automation.TreeScope]::Children, $isFrame) | Where-Object { $_.Current.Name -ceq $r.window })
    if ($frames.Count -ne 1) { throw 'Exact window title not found or ambiguous. List open windows and try again.' }
    $isApp = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ClassNameProperty, 'Windows.UI.Core.CoreWindow')
    $hosted = $frames[0].FindFirst([System.Windows.Automation.TreeScope]::Children, $isApp)
    if ($null -eq $hosted) {
      # A minimised Store app keeps its contents elsewhere until it is restored.
      try {
        $frames[0].GetCurrentPattern([System.Windows.Automation.WindowPattern]::Pattern).SetWindowVisualState('Normal')
        Start-Sleep -Milliseconds 700
        $hosted = $frames[0].FindFirst([System.Windows.Automation.TreeScope]::Children, $isApp)
      } catch {}
    }
    if ($null -eq $hosted) { throw 'Restore this app window first, then try again.' }
    # The app's own name, so protected apps such as Settings stay blocked.
    $app = Get-Process -Id $hosted.Current.ProcessId
    $found = @{ id = $frames[0].Current.ProcessId; handle = [string]$frames[0].Current.NativeWindowHandle; windowTitle = $r.window; processName = $app.ProcessName; hostedId = $app.Id }
  }
  return $found
}
function Get-Pattern($e, $id) {
  # Use the direct managed API rather than PowerShell's ref/out binding.
  try { return $e.GetCurrentPattern($id) } catch { return $null }
}
function Scan($root, $targetPids) {
  $walker = [System.Windows.Automation.TreeWalker]::RawViewWalker
  $queue = New-Object 'System.Collections.Generic.Queue[System.Windows.Automation.AutomationElement]'
  $queue.Enqueue($root)
  $results = New-Object System.Collections.ArrayList
  $observed = New-Object System.Collections.ArrayList
  $watch = [Diagnostics.Stopwatch]::StartNew()
  $visited = 0
  $hasPassword = $false
  $diagnostics = @{ visited = 0; sameProcess = 0; visible = 0; controlErrors = 0; traversalErrors = 0; lastError = ""; providers = @() }
  while ($queue.Count -gt 0 -and $visited -lt 450 -and $results.Count -lt 60 -and $watch.ElapsedMilliseconds -lt 4000) {
    $e = $queue.Dequeue()
    $visited++
    $diagnostics.visited = $visited
    try {
      $c = $e.Current
      if ($targetPids -notcontains $c.ProcessId) { continue }
      $diagnostics.sameProcess++
      if ($c.IsPassword) { $hasPassword = $true; break }
      if ($c.Name -match $protected -or $c.AutomationId -match $protected) { continue }
    } catch { $diagnostics.controlErrors++; continue }
    # Traversal must not depend on a container supporting any particular pattern.
    try {
      $child = $walker.GetFirstChild($e)
      while ($null -ne $child -and $queue.Count -lt 450 -and $watch.ElapsedMilliseconds -lt 4000) {
        $queue.Enqueue($child)
        $child = $walker.GetNextSibling($child)
      }
    } catch { $diagnostics.traversalErrors++ }
    try {
      if (-not $c.IsOffscreen -and $c.ControlType -eq [System.Windows.Automation.ControlType]::Text -and $observed.Count -lt 80) {
        $label = [string]$c.Name
        [void]$observed.Add($label.Substring(0, [Math]::Min(150,$label.Length)))
      }
      if ($c.IsEnabled -and -not $c.IsOffscreen) {
        $diagnostics.visible++
        if ($visited -eq 1) { continue }
        $role = $c.ControlType.ProgrammaticName.Replace('ControlType.', '')
        if ($diagnostics.providers.Count -lt 12) {
          try { $diagnostics.providers += @{ role = $role; patterns = @($e.GetSupportedPatterns() | ForEach-Object { $_.ProgrammaticName }) } } catch {}
        }
        $ops = @()
        $state = ''
        $value = Get-Pattern $e ([System.Windows.Automation.ValuePattern]::Pattern)
        if ($null -ne $value -and $role -in @('Edit','Document') -and -not $value.Current.IsReadOnly) { $ops += 'type' }
        $toggle = Get-Pattern $e ([System.Windows.Automation.TogglePattern]::Pattern)
        $selection = Get-Pattern $e ([System.Windows.Automation.SelectionItemPattern]::Pattern)
        $expand = Get-Pattern $e ([System.Windows.Automation.ExpandCollapsePattern]::Pattern)
        $invoke = Get-Pattern $e ([System.Windows.Automation.InvokePattern]::Pattern)
        if ($null -ne $toggle) { $ops += 'click'; $state = 'toggle:' + $toggle.Current.ToggleState }
        elseif ($null -ne $selection) { $ops += 'click'; $state = 'selected:' + $selection.Current.IsSelected }
        elseif ($null -ne $expand -and $expand.Current.ExpandCollapseState -ne 'LeafNode') { $ops += 'click'; $state = 'expand:' + $expand.Current.ExpandCollapseState }
        elseif ($null -ne $invoke) { $ops += 'click' }
        if ($c.Name -match $danger -or $c.AutomationId -match $danger) { $ops = @($ops | Where-Object { $_ -ne 'click' }) }
        if ($ops.Count -gt 0) {
          $name = [string]$c.Name
          if ($name.Length -gt 240) { $name = $name.Substring(0,240) }
          $id = [string]$c.AutomationId
          if ($id.Length -gt 240) { $id = $id.Substring(0,240) }
          $row = @{ name = $name; automationId = $id; role = $role; runtime = ($e.GetRuntimeId() -join ','); ops = @($ops); state = $state }
          [void]$results.Add(@{ info = $row; element = $e })
        }
      }
    } catch { $diagnostics.controlErrors++; $diagnostics.lastError = $_.Exception.GetType().Name }
  }
  if ($hasPassword) { throw 'Window contains a protected password field.' }
  return @{ rows = $results; observed = ($observed -join "|"); diagnostics = $diagnostics }
}
function Signature($rows) {
  return (@($rows | ForEach-Object { $_.info.runtime + '|' + $_.info.name + '|' + $_.info.state }) -join ";")
}
try {
  $target = Target
  if ($r.mode -eq 'target') { Emit @{ target = $target }; exit 0 }
  if ($target.id -ne $r.target.id -or $target.handle -cne $r.target.handle -or $target.processName -cne $r.target.processName) { throw 'Window identity changed. Inspect again.' }
  $root = [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr]([long]$target.handle))
  if ($root.Current.ProcessId -ne $target.id) { throw 'Window owner changed.' }
  $pids = @($target.id)
  if ($target.hostedId) { $pids += $target.hostedId }
  $scan = Scan $root $pids
  $rows = $scan.rows
  if ($r.mode -eq 'scan') { Emit @{ controls = @($rows | ForEach-Object { $_.info }); diagnostics = $scan.diagnostics }; exit 0 }
  if ($r.mode -ne 'action' -or $r.operation -notin @('click','type')) { throw 'Unsupported UI Automation operation.' }
  $matches = @($rows | Where-Object { $_.info.runtime -ceq $r.control.runtime -and $_.info.name -ceq $r.control.name -and $_.info.automationId -ceq $r.control.automationId -and $_.info.role -ceq $r.control.role -and $_.info.state -ceq $r.control.state -and $r.operation -in $_.info.ops })
  if ($matches.Count -ne 1) { throw 'Control is no longer uniquely available or its state changed. Inspect again.' }
  $e = $matches[0].element
  $c = $e.Current
  if ($pids -notcontains $c.ProcessId -or $c.IsPassword -or $c.IsOffscreen -or -not $c.IsEnabled -or $c.Name -match $protected -or $c.AutomationId -match $protected) { throw 'Control became unavailable or protected.' }
  if ($r.operation -eq 'type') {
    $value = Get-Pattern $e ([System.Windows.Automation.ValuePattern]::Pattern)
    if ($null -eq $value -or $value.Current.IsReadOnly) { throw 'Field is not writable through UI Automation.' }
    $value.SetValue([string]$r.text)
    $verified = $value.Current.Value -ceq [string]$r.text
  } else {
    if ($c.Name -match $danger -or $c.AutomationId -match $danger) { throw 'Protected action.' }
    $before = (Signature $rows) + $scan.observed
    $toggle = Get-Pattern $e ([System.Windows.Automation.TogglePattern]::Pattern)
    $selection = Get-Pattern $e ([System.Windows.Automation.SelectionItemPattern]::Pattern)
    $expand = Get-Pattern $e ([System.Windows.Automation.ExpandCollapsePattern]::Pattern)
    if ($null -ne $toggle) { $toggle.Toggle() }
    elseif ($null -ne $selection) { $selection.Select() }
    elseif ($null -ne $expand -and $expand.Current.ExpandCollapseState -ne 'LeafNode') {
      if ($expand.Current.ExpandCollapseState -eq 'Expanded') { $expand.Collapse() } else { $expand.Expand() }
    } else {
      $invoke = Get-Pattern $e ([System.Windows.Automation.InvokePattern]::Pattern)
      if ($null -eq $invoke) { throw 'Control no longer supports activation.' }
      $invoke.Invoke()
    }
    Start-Sleep -Milliseconds 300
    $verified = $false
    try {
      $afterTarget = Target
      if ($afterTarget.id -eq $target.id -and $afterTarget.handle -ceq $target.handle) {
        $afterScan = Scan $root $pids
        $verified = ($afterScan.rows.Count -gt 0 -and ((Signature $afterScan.rows) + $afterScan.observed) -cne $before)
      }
    } catch { $verified = $false }
  }
  Emit @{ performed = $true; verified = [bool]$verified }
} catch {
  Emit @{ error = $_.Exception.Message }
}
