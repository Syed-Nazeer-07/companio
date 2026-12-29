const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { runPowerShell } = require('./psHelper.cjs');
const { launchVerifiedApp } = require('./appLaunchController.cjs');
const quotePowerShell = (value) => "'" + String(value).replace(/'/g, "''") + "'";

function matchChromeProfile(profiles, name) {
  const wanted = String(name).trim().toLowerCase();
  const entries = Object.entries(profiles || {}).filter(([directory]) => /^(?:Default|Profile \d{1,3})$/.test(directory))
    .map(([directory, p]) => ({ directory, labels: [p.name, p.gaia_given_name, p.gaia_name].filter(Boolean).map(String) }));
  const names = entries.map(e => e.labels.join(' / '));
  for (const test of [label => label === wanted, label => label.split(/\s+/).includes(wanted)]) {
    const hits = entries.filter(e => e.labels.some(label => test(label.toLowerCase())));
    if (hits.length === 1) return { directory: hits[0].directory, names };
    if (hits.length > 1) return { several: true, names };
  }
  return { names };
}

// Both values are checked against fixed lists before they reach the script.
function radioScript(radio, state) {
  const kind = radio === 'wifi' ? 'WiFi' : 'Bluetooth';
  return `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -like 'IAsyncOperation*' })[0]
function Await($operation, $type) { $task = $asTask.MakeGenericMethod($type).Invoke($null, @($operation)); if (-not $task.Wait(10000)) { throw 'Windows did not answer in time.' }; $task.Result }
$null = [Windows.Devices.Radios.Radio,Windows.System.Devices,ContentType=WindowsRuntime]
$null = [Windows.Devices.Radios.RadioAccessStatus,Windows.System.Devices,ContentType=WindowsRuntime]
if ((Await ([Windows.Devices.Radios.Radio]::RequestAccessAsync()) ([Windows.Devices.Radios.RadioAccessStatus])) -ne 'Allowed') { 'COMPANIO_DENIED'; return }
$all = Await ([Windows.Devices.Radios.Radio]::GetRadiosAsync()) ([System.Collections.Generic.IReadOnlyList[Windows.Devices.Radios.Radio]])
$radio = @($all | Where-Object { $_.Kind -eq '${kind}' })[0]
if (-not $radio) { 'COMPANIO_NO_RADIO'; return }
if ((Await ($radio.SetStateAsync('${state === 'on' ? 'On' : 'Off'}')) ([Windows.Devices.Radios.RadioAccessStatus])) -ne 'Allowed') { 'COMPANIO_DENIED'; return }
Start-Sleep -Milliseconds 700
"COMPANIO_RADIO=$($radio.State)"
`;
}

class WinAppsController {
  constructor(run = runPowerShell) {
    this.runPowerShell = run;
  }

  // A successful protocol/file association proves only that Windows accepted
  // a launch request. Never imply the app's window or signed-in state was
  // confirmed when no process/window was actually inspected.
  async sendLaunchRequest(script, label) {
    try {
      await this.runPowerShell("$ErrorActionPreference = 'Stop'\n" + script);
      return {
        success:true,verified:true,handoffOnly:true,
        verificationScope:'windows-launch-handoff',
        message:'Windows accepted the request for ' + label + '. The app window was not independently verified.'
      };
    } catch(error) {
      return {success:false,verified:false,error:'Windows could not launch ' + label + ': ' + (error?.message || 'Request rejected.')};
    }
  }

  // Launch Windows Calculator
  async launchCalculator() {
    try {
      const script = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Start-Process "calc.exe" -ErrorAction Stop
$found = $false
for ($i = 0; $i -lt 16; $i++) {
  Start-Sleep -Milliseconds 250
  if (Get-Process -Name "CalculatorApp","Calculator","calc" -ErrorAction SilentlyContinue | Select-Object -First 1) {
    $found = $true
    break
  }
}
if ($found) { Write-Output 'COMPANIO_CALC_RUNNING' } else { Write-Output 'COMPANIO_CALC_NOT_FOUND' }
`;
      const { stdout } = await this.runPowerShell(script);
      const isRunning = stdout.trim() === 'COMPANIO_CALC_RUNNING';
      return {
        success: isRunning,
        message: isRunning ? 'Calculator launched successfully' : 'Calculator launch attempted, but process was not confirmed',
        error: isRunning ? undefined : 'Calculator process could not be confirmed.',
        verified: isRunning
      };
    } catch (err) {
      return { success: false, error: err.message, verified: false };
    }
  }

  // Close Calculator
  async closeCalculator() {
    try {
      const script = `
$ProgressPreference = 'SilentlyContinue'
Get-Process -Name "CalculatorApp","Calculator","calc" -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Milliseconds 600
$rem = Get-Process -Name "CalculatorApp","Calculator","calc" -ErrorAction SilentlyContinue
($rem -eq $null).ToString()
`;
      const { stdout } = await this.runPowerShell(script);
      const isClosed = stdout.trim().toLowerCase() === 'true';
      return {
        success: isClosed,
        message: isClosed ? 'Calculator closed' : 'Calculator terminated',
        verified: isClosed
      };
    } catch (err) {
      return { success: false, error: err.message, verified: false };
    }
  }

  // Open File Explorer
  async openFileExplorer(targetFolder = '') {
    try {
      if (typeof targetFolder !== 'string' || targetFolder.length > 1024 || /[\u0000-\u001f]/.test(targetFolder)) {
        throw new Error('Invalid File Explorer folder.');
      }
      const request = targetFolder.trim();
      const key = request.toLowerCase().replace(/^my\s+/, '');
      const knownFolders = {
        desktop: 'Desktop', downloads: 'Downloads', documents: 'Documents',
        pictures: 'Pictures', music: 'Music', videos: 'Videos'
      };
      const resolvedPath = request
        ? (Object.hasOwn(knownFolders, key) ? path.join(os.homedir(), knownFolders[key]) : request)
        : '';
      if (resolvedPath && !path.isAbsolute(resolvedPath) && !path.win32.isAbsolute(resolvedPath)) {
        throw new Error('Choose a standard Windows folder or an absolute directory path.');
      }
      if (resolvedPath && (!fs.existsSync(resolvedPath) || !fs.statSync(resolvedPath).isDirectory())) {
        return {
          success: false, verified: false,
          error: 'The requested File Explorer directory does not exist.'
        };
      }

      // On Windows 11 an Explorer process may already be running. Its mere
      // existence does not prove we opened the intended folder, so inspect
      // the actual Explorer shell window locations after the launch.
      const script = [
        "$ErrorActionPreference = 'Stop'",
        '$shell = New-Object -ComObject Shell.Application',
        '$target = ' + quotePowerShell(resolvedPath),
        "$windowsBefore = @($shell.Windows() | Where-Object { $_.FullName -like '*explorer.exe' }).Count",
        "if ($target) { Start-Process -FilePath 'explorer.exe' -ArgumentList ('\"' + $target + '\"') -ErrorAction Stop }",
        "else { Start-Process -FilePath 'explorer.exe' -ErrorAction Stop }",
        '$confirmed = $false',
        'for ($i = 0; $i -lt 16; $i++) {',
        '  Start-Sleep -Milliseconds 250',
        "  $wins = @($shell.Windows() | Where-Object { $_.FullName -like '*explorer.exe' })",
        '  if (!$target) {',
        '    if ($wins.Count -gt $windowsBefore) { $confirmed = $true; break }',
        '    continue',
        '  }',
        '  foreach ($w in $wins) {',
        '    try {',
        '      $url = [string]$w.LocationURL',
        "      if ($url -like 'file:*') {",
        '        $localPath = ([Uri]$url).LocalPath',
        "        if ([string]::Equals($localPath.TrimEnd('\\'), $target.TrimEnd('\\'), [StringComparison]::OrdinalIgnoreCase)) {",
        '          $confirmed = $true; break',
        '        }',
        '      }',
        '    } catch {}',
        '  }',
        '  if ($confirmed) { break }',
        '}',
        "if ($confirmed) { 'COMPANIO_EXPLORER_OPENED' } else { 'COMPANIO_EXPLORER_UNVERIFIED' }"
      ].join('\n');
      const { stdout } = await this.runPowerShell(script);
      const verified = stdout.trim() === 'COMPANIO_EXPLORER_OPENED';
      return {
        success: verified, verified,
        path: resolvedPath || undefined,
        message: verified ? 'File Explorer window confirmed.' : 'File Explorer launch was sent but could not be verified.',
        error: verified ? undefined : 'No matching File Explorer window was detected after the launch.'
      };
    } catch (err) {
      return { success: false, verified: false, error: err.message };
    }
  }

  // Launch VS Code
  async launchVSCode(projectPath = '') {
    try {
      if (typeof projectPath !== 'string') throw new Error('Invalid VS Code project path');
      const target = projectPath.trim();
      if (target && (!fs.existsSync(target) || !fs.statSync(target).isDirectory())) {
        return { success: false, verified: false, error: 'VS Code project folder does not exist.' };
      }
      const script = [
        "$ErrorActionPreference = 'Stop'",
        // Started detached: VS Code must not inherit this script's output, or
        // the script never ends and a launch that worked is reported as failed.
        "Start-Process -FilePath 'code' -WindowStyle Hidden" + (target ? ' -ArgumentList ' + quotePowerShell('"' + target + '"') : ''),
        '$found = $false',
        'for ($i = 0; $i -lt 16; $i++) {',
        '  Start-Sleep -Milliseconds 250',
        "  if (Get-Process -Name 'Code' -ErrorAction SilentlyContinue | Select-Object -First 1) { $found = $true; break }",
        '}',
        "if ($found) { 'COMPANIO_CODE_RUNNING' } else { 'COMPANIO_CODE_NOT_FOUND' }"
      ].join('\n');
      const { stdout } = await this.runPowerShell(script);
      const verified = stdout.trim() === 'COMPANIO_CODE_RUNNING';
      return {
        success: verified,
        verified,
        message: verified ? 'Visual Studio Code process is running.' : 'VS Code launch attempted, but no running process was confirmed.',
        error: verified ? undefined : 'Could not verify VS Code started.'
      };
    } catch (err) {
      return { success: false, verified: false, error: err.message };
    }
  }

  // Launch Spotify
  async launchSpotify() {
    try {
      const script = [
        "$ErrorActionPreference = 'Stop'",
        'Start-Process -FilePath "spotify:" -ErrorAction Stop',
        '$found = $false',
        'for ($i = 0; $i -lt 16; $i++) {',
        '  Start-Sleep -Milliseconds 250',
        "  if (Get-Process -Name 'Spotify' -ErrorAction SilentlyContinue | Select-Object -First 1) { $found = $true; break }",
        '}',
        "if ($found) { 'COMPANIO_SPOTIFY_RUNNING' } else { 'COMPANIO_SPOTIFY_NOT_FOUND' }"
      ].join('\n');
      const { stdout } = await this.runPowerShell(script);
      const verified = stdout.trim() === 'COMPANIO_SPOTIFY_RUNNING';
      return {
        success: verified,
        verified,
        message: verified ? 'Spotify process is running.' : 'Spotify launch requested, but its process was not found.',
        error: verified ? undefined : 'Spotify could not be verified. Confirm that it is installed.'
      };
    } catch (err) {
      return { success: false, verified: false, error: err.message };
    }
  }

  // Control Spotify media (Play, Pause, Next, Previous)
  async controlMedia(action) {
    try {
      // VK_MEDIA_PLAY_PAUSE is a toggle, NOT an idempotent play/pause
      // operation. Never send it for a requested explicit media state.
      if (action === 'play' || action === 'pause') {
        return {
          success: false, verified: false,
          error: 'Windows global media control is a toggle. Cannot guarantee play or pause without a readable media session.'
        };
      }
      let vkCode = 179;
      let label = 'Play/Pause';
      if (action === 'next') { vkCode = 176; label = 'Next Track'; }
      if (action === 'prev' || action === 'previous') { vkCode = 177; label = 'Previous Track'; }
      if (action === 'play') { vkCode = 179; label = 'Play'; }
      if (action === 'pause') { vkCode = 179; label = 'Pause'; }

      const script = `
$sig = @'
[DllImport("user32.dll")]
public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
'@
if (-not ('Win32.Win32MediaKey' -as [type])) {
  Add-Type -MemberDefinition $sig -Name "Win32MediaKey" -Namespace "Win32" | Out-Null
}
[Win32.Win32MediaKey]::keybd_event(${vkCode}, 0, 0, [UIntPtr]::Zero)
[Win32.Win32MediaKey]::keybd_event(${vkCode}, 0, 2, [UIntPtr]::Zero)
`;
      await this.runPowerShell(script);
      return {
        success: true,
        message: `Media key sent: ${label}; playback state is not independently verified.`,
        error: 'Media key was sent, but Windows did not confirm a change in the active media session.',
        action,
        verified: false
      };
    } catch (err) {
      return { success: false, error: err.message, verified: false };
    }
  }

  // Play Spotify specific track
  async playSpotifyTrack(query) {
    try {
      if (typeof query !== 'string' || !query.trim()) {
        throw new Error('Spotify search needs a song or artist.');
      }
      const uri = 'spotify:search:' + encodeURIComponent(query);
      await this.runPowerShell('Start-Process -FilePath ' + quotePowerShell(uri) + ' -ErrorAction Stop');
      return {
        success: true,
        verified: false,
        message: 'Opened a Spotify search for "' + query + '"; actual playback has not been confirmed.',
        error: 'Spotify search was opened, but playback cannot be verified or started automatically.'
      };
    } catch (err) {
      return { success: false, verified: false, error: err.message };
    }
  }

  // Minimize active window
  async setTheme(mode) {
    if (mode !== 'dark' && mode !== 'light') return { success: false, verified: false, error: 'Theme must be dark or light.' };
    const value = mode === 'dark' ? 0 : 1;
    const script = `
$key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize'
Set-ItemProperty -Path $key -Name AppsUseLightTheme -Value ${value} -Type DWord -ErrorAction Stop
Set-ItemProperty -Path $key -Name SystemUsesLightTheme -Value ${value} -Type DWord -ErrorAction Stop
if (-not ('Companio.Theme' -as [type])) {
  Add-Type -Namespace Companio -Name Theme -MemberDefinition '[DllImport("user32.dll", CharSet=CharSet.Auto)] public static extern IntPtr SendMessageTimeout(IntPtr h, uint m, UIntPtr w, string l, uint f, uint t, out UIntPtr r);'
}
$r = [UIntPtr]::Zero
[void][Companio.Theme]::SendMessageTimeout([IntPtr]0xffff, 0x1A, [UIntPtr]::Zero, 'ImmersiveColorSet', 2, 2000, [ref]$r)
$now = Get-ItemProperty -Path $key
Write-Output "COMPANIO_THEME=$($now.AppsUseLightTheme),$($now.SystemUsesLightTheme)"
`;
    try {
      const result = await this.runPowerShell(script, 15000);
      if (String(result?.stdout || '').includes(`COMPANIO_THEME=${value},${value}`)) {
        return { success: true, verified: true, message: `Windows is now in ${mode} mode.` };
      }
      return { success: false, verified: false, error: 'Windows did not confirm the theme change.' };
    } catch (error) {
      return { success: false, verified: false, error: error.message };
    }
  }

  // Wi-Fi and Bluetooth through the same Windows API the quick settings use.
  async setRadio(radio, state) {
    const name = { wifi: 'Wi-Fi', bluetooth: 'Bluetooth' }[radio];
    if (!name || !['on', 'off'].includes(state)) return { success: false, verified: false, error: 'Choose Wi-Fi or Bluetooth, on or off.' };
    try {
      const out = String((await this.runPowerShell(radioScript(radio, state), 25000))?.stdout || '');
      const now = /COMPANIO_RADIO=(On|Off)/.exec(out)?.[1];
      if (now?.toLowerCase() === state) return { success: true, verified: true, message: name + ' is ' + state + '.' };
      return { success: false, verified: false, error: out.includes('COMPANIO_NO_RADIO') ? 'This PC has no ' + name + ' switch.'
        : out.includes('COMPANIO_DENIED') ? 'Windows would not let me change ' + name + '. Check Settings, Privacy, Radios.'
        : 'Windows did not confirm that ' + name + ' changed.' };
    } catch (error) {
      return { success: false, verified: false, error: error.message };
    }
  }

  async minimizeActiveWindow() {
    // The previous Alt+N SendKeys shortcut was context-dependent and could
    // type into the user's active application or act on the wrong window.
    return {
      success: false,
      verified: false,
      error: 'Reliable active-window minimization is not yet available; no keyboard shortcut was sent.'
    };
  }

  // Take Screenshot
  async takeScreenshot() {
    try {
      // Windows can redirect Pictures to OneDrive or another known folder.
      // Respect that setting so users can actually find captured screenshots.
      let picturesDir = path.join(os.homedir(), 'Pictures');
      try {
        const response = await this.runPowerShell("[Environment]::GetFolderPath('MyPictures')");
        const configured = typeof response?.stdout === 'string' ? response.stdout.trim() : '';
        if (configured && configured.length <= 1024 &&
            !/[\u0000-\u001f]/.test(configured) &&
            (path.isAbsolute(configured) || path.win32.isAbsolute(configured))) {
          picturesDir = configured;
        }
      } catch { /* Fallback to the profile's Pictures directory. */ }
      const dir = path.join(picturesDir, 'Companio_Captures');
      fs.mkdirSync(dir, { recursive: true });
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
      const filename = `Companio_Screenshot_${timestamp}_${crypto.randomBytes(3).toString('hex')}.png`;
      const fullPath = path.join(dir, filename);

      const script = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$bmp = New-Object System.Drawing.Bitmap $bounds.Width, $bounds.Height
$graphics = $null
try {
  $graphics = [System.Drawing.Graphics]::FromImage($bmp)
  $graphics.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
  $bmp.Save(${quotePowerShell(fullPath)}, [System.Drawing.Imaging.ImageFormat]::Png)
} finally {
  if ($null -ne $graphics) { $graphics.Dispose() }
  $bmp.Dispose()
}
Test-Path -LiteralPath ${quotePowerShell(fullPath)}
`;
      await this.runPowerShell(script);
      const fileExists = fs.existsSync(fullPath) && fs.statSync(fullPath).size > 128;
      let verified = false;
      if (fileExists) {
        const fd = fs.openSync(fullPath, 'r');
        try {
          const header = Buffer.alloc(24);
          const bytes = fs.readSync(fd, header, 0, header.length, 0);
          verified = bytes === header.length &&
            header.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) &&
            header.toString('ascii', 12, 16) === 'IHDR' &&
            header.readUInt32BE(16) > 0 && header.readUInt32BE(20) > 0;
        } finally {
          fs.closeSync(fd);
        }
      }
      if (!verified && fs.existsSync(fullPath)) {
        try { fs.unlinkSync(fullPath); } catch { /* Do not mask the capture error. */ }
      }
      return {
        success: verified,
        message: verified ? `Screenshot saved to ${fullPath}` : 'Screenshot PNG could not be verified.',
        error: verified ? undefined : 'Screenshot file is missing, empty, or not a valid PNG.',
        filePath: fullPath,
        verified
      };
    } catch (err) {
      return { success: false, error: err.message, verified: false };
    }
  }

  // Launch Notepad
  async launchNotepad() {
    return launchVerifiedApp('notepad');
  }

  // Launch Paint
  async launchPaint() {
    return launchVerifiedApp('paint');
  }

  // Launch Task Manager
  async launchTaskManager() {
    return launchVerifiedApp('taskmgr');
  }

  // Launch Snipping Tool
  async launchSnippingTool() {
    return this.sendLaunchRequest('Start-Process "snippingtool.exe" -ErrorAction Stop','Snipping Tool');
  }

  // Launch Windows Terminal
  async launchTerminal(program) {
    // A fixed list: nothing the user says becomes a shell command.
    if (['agy', 'claude', 'codex', 'gemini'].includes(program)) {
      return this.sendLaunchRequest(`$a=@('powershell.exe','-NoExit','-Command','${program}'); try { Start-Process "wt.exe" -ArgumentList $a -ErrorAction Stop } catch { Start-Process "powershell.exe" -ArgumentList $a[1..3] -ErrorAction Stop }`, `${program} in a terminal`);
    }
    return this.sendLaunchRequest('try { Start-Process "wt.exe" -ErrorAction Stop } catch { Start-Process "powershell.exe" -ErrorAction Stop }','Windows Terminal (PowerShell fallback)');
  }

  // Open Windows Settings
  async openSettings() {
    return this.sendLaunchRequest('Start-Process "ms-settings:" -ErrorAction Stop','Windows Settings');
  }

  // Lock Workstation
  async lockWorkstation() {
    try {
      await this.runPowerShell('rundll32.exe user32.dll,LockWorkStation');
      return {
        success: true, verified: false,
        message: 'Windows lock request was issued; the locked state was not observed.',
        error: 'Lock request sent, but Windows did not return confirmation of the locked state.'
      };
    } catch (err) {
      return { success: false, error: err.message, verified: false };
    }
  }

  // Launch Command Prompt
  async launchCmd() {
    return launchVerifiedApp('cmd');
  }

  // Launch Windows PowerShell
  async launchPowerShell() {
    return launchVerifiedApp('powershell');
  }

  // Launch Windows Camera
  async launchCamera() {
    return this.sendLaunchRequest('Start-Process "microsoft.windows.camera:" -ErrorAction Stop','Windows Camera');
  }

  // Launch Windows Clock & Alarms
  async launchClock() {
    return this.sendLaunchRequest('Start-Process "ms-clock:" -ErrorAction Stop','Windows Clock');
  }

  // Launch Windows Weather
  async launchWeather() {
    return this.sendLaunchRequest('Start-Process "bingweather:" -ErrorAction Stop','Windows Weather');
  }

  // Launch Microsoft Edge
  async launchEdge() {
    return launchVerifiedApp('edge');
  }

  // Launch Google Chrome
  async launchChrome() {
    return launchVerifiedApp('chrome');
  }

  // Picks one of the person's own Chrome profiles. Only profile names are read; nothing signs in.
  async openChromeProfile(name, stateFile = path.join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'User Data', 'Local State')) {
    let profiles;
    try { profiles = JSON.parse(fs.readFileSync(stateFile, 'utf8')).profile.info_cache; }
    catch { return { success: false, verified: false, error: 'I could not read your Chrome profiles.' }; }
    const found = matchChromeProfile(profiles, name);
    if (!found.directory) return { success: false, verified: false, error: (found.several ? 'More than one Chrome profile matches ' : 'No Chrome profile is called ') + name + '. Yours are: ' + found.names.join(', ') + '.' };
    try {
      return await this.sendLaunchRequest(`Start-Process -FilePath 'chrome.exe' -ArgumentList '--profile-directory="${found.directory}"' -ErrorAction Stop`, 'Google Chrome');
    } catch {
      return { success: false, verified: false, error: 'I could not start Google Chrome.' };
    }
  }

  // Launch Discord
  async launchDiscord() {
    try {
      const script = `
$discordPath = "$env:LOCALAPPDATA\\Discord\\Update.exe"
if (Test-Path $discordPath) {
  Start-Process $discordPath -ArgumentList "--processStart Discord.exe"
} else {
  Start-Process "https://discord.com/app"
}
`;
      return await this.sendLaunchRequest(script,'Discord (desktop or web)');
    } catch (err) {
      return { success: false, error: err.message, verified: false };
    }
  }

  // Launch Steam
  async launchSteam() {
    try {
      return await this.sendLaunchRequest('try { Start-Process "steam://open/main" -ErrorAction Stop } catch { Start-Process "https://store.steampowered.com" -ErrorAction Stop }','Steam (desktop or web)');
    } catch (err) {
      return { success: false, error: err.message, verified: false };
    }
  }

  // Empty Windows Recycle Bin
  async emptyRecycleBin() {
    try {
      await this.runPowerShell('Clear-RecycleBin -Force -ErrorAction Stop');
      return { success: true, message: 'Recycle Bin clear command completed; contents not independently verified.', verified: false };
    } catch (err) {
      return { success: false, error: err.message, verified: false };
    }
  }

  // Show Desktop / Minimize All Windows
  async showDesktop() {
    try {
      await this.runPowerShell('(New-Object -ComObject Shell.Application).MinimizeAll()');
      return {
        success: true, verified: false,
        message: 'Windows was asked to minimize open windows; resulting desktop visibility is not verified.',
        error: 'Show Desktop was requested, but window state could not be independently checked.'
      };
    } catch (err) {
      return { success: false, error: err.message, verified: false };
    }
  }

  // Check Battery Status
  async getBatteryStatus() {
    try {
      const script = `
$b = Get-CimInstance -ClassName Win32_Battery -ErrorAction SilentlyContinue
if ($b) {
  $status = if ($b.BatteryStatus -eq 2) { "Charging" } else { "Discharging" }
  "$($b.EstimatedChargeRemaining)% ($status)"
} else {
  "No battery was reported by Windows; charging state is unknown"
}
`;
      const { stdout } = await this.runPowerShell(script);
      const info = stdout.trim();
      if (!info) return { success: false, verified: false, error: 'Windows did not return battery status.' };
      return { success: true, message: `Battery status: ${info}`, battery: info, verified: true };
    } catch (err) {
      return { success: false, error: err.message, verified: false };
    }
  }

  // Check System Hardware Specs
  async getSystemSpecs() {
    try {
      const script = `
$ProgressPreference = 'SilentlyContinue'
$cpu = (@(Get-CimInstance Win32_Processor)[0].Name).Trim()
$ram = [math]::Round((Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory / 1GB)
$os = (Get-CimInstance Win32_OperatingSystem).Caption.Trim()
"$os | $cpu | $($ram)GB RAM"
`;
      const { stdout } = await this.runPowerShell(script);
      const specs = stdout.trim();
      const fields = specs.split('|').map(part => part.trim());
      if (fields.length !== 3 || fields.some(part => !part) || !/\b\d+GB RAM\b/i.test(fields[2])) {
        return { success: false, verified: false, error: 'Windows returned incomplete hardware specifications.' };
      }
      return { success: true, message: `System: ${specs}`, specs, verified: true };
    } catch (err) {
      return { success: false, error: err.message, verified: false };
    }
  }

  // Open specific Windows Settings page
  async openSettingsCategory(category = '') {
    try {
      const cat = (category || '').toLowerCase();
      let uri = 'ms-settings:';
      let name = 'Settings';
      const pages = {
        wallpaper: ['personalization-background', 'Wallpaper'], lockscreen: ['lockscreen', 'Lock screen'], themes: ['themes', 'Themes'],
        colors: ['colors', 'Colors'], taskbar: ['taskbar', 'Taskbar'], nightlight: ['nightlight', 'Night light'],
        notifications: ['notifications', 'Notifications'], mouse: ['mousetouchpad', 'Mouse'], keyboard: ['typing', 'Keyboard'],
        time: ['dateandtime', 'Date and time'], language: ['regionlanguage', 'Language'], privacy: ['privacy', 'Privacy'],
        storage: ['storagesense', 'Storage'], accounts: ['yourinfo', 'Accounts'], printers: ['printers', 'Printers'],
        camera: ['privacy-webcam', 'Camera'], microphone: ['privacy-microphone', 'Microphone'], defaultapps: ['defaultapps', 'Default apps'],
        startup: ['startupapps', 'Startup apps'], about: ['about', 'About'], personalization: ['personalization', 'Personalization']
      };
      if (Object.hasOwn(pages, cat)) {
        uri += pages[cat][0];
        name = pages[cat][1] + ' Settings';
      } else if (cat.includes('wifi') || cat.includes('network') || cat.includes('internet')) {
        uri = 'ms-settings:network-wifi';
        name = 'Wi-Fi & Network Settings';
      } else if (cat.includes('bluetooth') || cat.includes('device')) {
        uri = 'ms-settings:bluetooth';
        name = 'Bluetooth & Devices Settings';
      } else if (cat.includes('display') || cat.includes('resolution') || cat.includes('monitor')) {
        uri = 'ms-settings:display';
        name = 'Display Settings';
      } else if (cat.includes('sound') || cat.includes('audio')) {
        uri = 'ms-settings:sound';
        name = 'Sound Settings';
      } else if (cat.includes('app') || cat.includes('program') || cat.includes('installed')) {
        uri = 'ms-settings:appsfeatures';
        name = 'Installed Apps Settings';
      } else if (cat.includes('update') || cat.includes('patch')) {
        uri = 'ms-settings:windowsupdate';
        name = 'Windows Update';
      } else if (cat.includes('power') || cat.includes('battery')) {
        uri = 'ms-settings:powersleep';
        name = 'Power & Battery Settings';
      }

      return await this.sendLaunchRequest(`Start-Process "${uri}" -ErrorAction Stop`,name);
    } catch (err) {
      return { success: false, error: err.message, verified: false };
    }
  }

  // Open a validated web address in the browser the user named.
  async openInBrowser(url, browser) {
    const name = browser === 'chrome' ? 'Google Chrome' : 'Microsoft Edge';
    const exe = browser === 'chrome' ? 'chrome.exe' : 'msedge.exe';
    const encoded = Buffer.from(url, 'utf8').toString('base64');
    try {
      return await this.sendLaunchRequest(`$address = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encoded}')); Start-Process -FilePath '${exe}' -ArgumentList $address -ErrorAction Stop`, name);
    } catch {
      return { success: false, verified: false, error: 'I could not start ' + name + '.' };
    }
  }

  // Set Monitor Brightness
  async setBrightness(level) {
    try {
      if (typeof level !== 'number' || !Number.isFinite(level)) throw new Error('Invalid brightness level');
      const clamped = Math.max(10, Math.min(100, Math.round(level)));
      const script = `
$ProgressPreference = 'SilentlyContinue'
$m = Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightnessMethods -ErrorAction SilentlyContinue | Select-Object -First 1
if ($m) {
  Invoke-CimMethod -InputObject $m -MethodName WmiSetBrightness -Arguments @{ Timeout = [uint32]1; Brightness = [byte]${clamped} } -ErrorAction Stop | Out-Null
  # The panel reports the new level a moment later and may round it to a step it supports.
  $result = "unverified"
  foreach ($try in 1..8) {
    Start-Sleep -Milliseconds 150
    $after = Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightness -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($after -and [math]::Abs([int]$after.CurrentBrightness - ${clamped}) -le 3) { $result = "ok"; break }
  }
  Write-Output $result
} else {
  $w = Get-WmiObject -Namespace root/WMI -Class WmiMonitorBrightnessMethods -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($w) {
    $w.WmiSetBrightness(1, ${clamped}) | Out-Null
    $after = Get-WmiObject -Namespace root/WMI -Class WmiMonitorBrightness -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($after -and [int]$after.CurrentBrightness -eq ${clamped}) { Write-Output "ok" }
    else { Write-Output "unverified" }
  } else {
    Write-Output "unsupported"
  }
}
`;
      const { stdout } = await this.runPowerShell(script);
      const ok = stdout.trim() === 'ok';
      return {
        success: ok,
        message: ok ? `Screen brightness set to ${clamped}%` : 'Brightness could not be verified or is unsupported on this display',
        level: clamped,
        verified: ok
      };
    } catch (err) {
      return { success: false, error: err.message, verified: false };
    }
  }

  // Change Monitor Brightness
  async changeBrightness(delta) {
    try {
      if (typeof delta !== 'number' || !Number.isFinite(delta) || Math.abs(delta) > 100) throw new Error('Invalid brightness adjustment');
      const script = `
$ProgressPreference = 'SilentlyContinue'
$cur = Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightness -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $cur) { $cur = Get-WmiObject -Namespace root/WMI -Class WmiMonitorBrightness -ErrorAction SilentlyContinue | Select-Object -First 1 }
$lvl = if ($cur) { [int]$cur.CurrentBrightness } else { 70 }
$target = [math]::Max(10, [math]::Min(100, $lvl + ${Math.round(delta)}))
$m = Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightnessMethods -ErrorAction SilentlyContinue | Select-Object -First 1
if ($m) {
  Invoke-CimMethod -InputObject $m -MethodName WmiSetBrightness -Arguments @{ Timeout = [uint32]1; Brightness = [byte]$target } -ErrorAction Stop | Out-Null
  # The panel reports the new level a moment later and may round it to a step it supports.
  $result = "unverified"
  foreach ($try in 1..8) {
    Start-Sleep -Milliseconds 150
    $after = Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightness -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $after) { continue }
    $now = [int]$after.CurrentBrightness
    if ([math]::Abs($now - [int]$target) -le 3 -or (($now - $lvl) * ${Math.sign(delta)}) -gt 0) { $result = "$now"; break }
  }
  $result
} else {
  $w = Get-WmiObject -Namespace root/WMI -Class WmiMonitorBrightnessMethods -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($w) {
    $w.WmiSetBrightness(1, $target) | Out-Null
    $after = Get-WmiObject -Namespace root/WMI -Class WmiMonitorBrightness -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($after -and [int]$after.CurrentBrightness -eq [int]$target) { "$target" } else { "unverified" }
  } else {
    "unsupported"
  }
}
`;
      const { stdout } = await this.runPowerShell(script);
      const res = stdout.trim();
      const ok = /^\d+$/.test(res);
      return {
        success: ok,
        message: ok ? `Brightness changed to ${res}%` : 'Brightness could not be verified or is unsupported on this display',
        verified: ok
      };
    } catch (err) {
      return { success: false, error: err.message, verified: false };
    }
  }

  // Get Clipboard Content
  async getClipboardText() {
    try {
      const { stdout } = await this.runPowerShell('Get-Clipboard -ErrorAction SilentlyContinue');
      const text = stdout.trim();
      return {
        success: true,
        message: text ? `Clipboard: "${text.substring(0, 100)}${text.length > 100 ? '...' : ''}"` : 'Clipboard is empty',
        clipboard: text,
        verified: true
      };
    } catch (err) {
      return { success: false, error: err.message, verified: false };
    }
  }

  // Clear Clipboard Content
  async clearClipboard() {
    try {
      const { stdout } = await this.runPowerShell([
        'Set-Clipboard -Value $null -ErrorAction Stop',
        '$remaining = Get-Clipboard -Raw -ErrorAction SilentlyContinue',
        "if ([string]::IsNullOrEmpty($remaining)) { 'COMPANIO_CLIPBOARD_EMPTY' } else { 'COMPANIO_CLIPBOARD_NOT_EMPTY' }"
      ].join('\n'));
      const verified = stdout.trim() === 'COMPANIO_CLIPBOARD_EMPTY';
      return {
        success: verified,
        verified,
        message: verified ? 'Clipboard is empty.' : 'Clipboard clear could not be verified.',
        error: verified ? undefined : 'Clipboard content remained or Windows did not confirm it was cleared.'
      };
    } catch (err) {
      return { success: false, error: err.message, verified: false };
    }
  }

  // Check Local IP and Network info
  async getNetworkIp() {
    try {
      const script = `
$ProgressPreference = 'SilentlyContinue'
$addr = Get-NetIPAddress -AddressFamily IPv4 -InterfaceAlias "Wi-Fi*","Ethernet*" -ErrorAction SilentlyContinue | Where-Object { $_.IPAddress -notlike '169.254.*' -and $_.IPAddress -ne '127.0.0.1' } | Select-Object -First 1
if (-not $addr) {
  $addr = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.IPAddress -notlike '169.254.*' -and $_.IPAddress -ne '127.0.0.1' } | Select-Object -First 1
}
if (-not $addr) {
  $addr = Get-NetIPAddress -AddressFamily IPv4 -InterfaceAlias "Wi-Fi*","Ethernet*" -ErrorAction SilentlyContinue | Select-Object -First 1
}
$ip = $addr.IPAddress
$conn = (Get-NetConnectionProfile -InterfaceIndex $addr.InterfaceIndex -ErrorAction SilentlyContinue | Select-Object -First 1).Name
if (-not $conn) { $conn = (Get-NetConnectionProfile -ErrorAction SilentlyContinue | Select-Object -First 1).Name }
"$ip on $conn"
`;
      const { stdout } = await this.runPowerShell(script);
      const netInfo = stdout.trim();
      if (!/\b(?:\d{1,3}\.){3}\d{1,3}\b/.test(netInfo)) {
        return { success: false, verified: false, error: 'Windows did not return a valid local IPv4 address.' };
      }
      return {
        success: true,
        message: `Network: ${netInfo}`,
        network: netInfo,
        verified: true
      };
    } catch (err) {
      return { success: false, error: err.message, verified: false };
    }
  }
}

module.exports = new WinAppsController();
module.exports.radioScript = radioScript;
module.exports.WinAppsController = WinAppsController;
