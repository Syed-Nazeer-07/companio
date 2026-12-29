'use strict';

const { runPowerShell } = require('./psHelper.cjs');

const FOCUS_MODES = Object.freeze(new Set(['off', 'priority', 'alarms']));

const POWER_COMMANDS = Object.freeze({
  sleep: {
    label: 'put this PC to sleep',
    script: "Start-Process -FilePath 'rundll32.exe' -ArgumentList 'powrprof.dll,SetSuspendState','0,1,0' -ErrorAction Stop\nWrite-Output 'OK|sleep'"
  },
  hibernate: {
    label: 'hibernate this PC',
    script: "& shutdown.exe /h\nif ($LASTEXITCODE -ne 0) { throw \"shutdown /h failed with exit code $LASTEXITCODE\" }\nWrite-Output 'OK|hibernate'"
  },
  restart: {
    label: 'restart this PC in 5 seconds',
    script: "& shutdown.exe /r /t 5\nif ($LASTEXITCODE -ne 0) { throw \"shutdown /r failed with exit code $LASTEXITCODE\" }\nWrite-Output 'OK|restart'"
  },
  shutdown: {
    label: 'shut down this PC in 5 seconds',
    script: "& shutdown.exe /s /t 5\nif ($LASTEXITCODE -ne 0) { throw \"shutdown /s failed with exit code $LASTEXITCODE\" }\nWrite-Output 'OK|shutdown'"
  }
});

const MIC_AUDIO_SCRIPT = `
if (-not ('CompanioMicAudio' -as [type])) {
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface ICompanioMicEndpointVolume {
    int RegisterControlChangeNotify(IntPtr pNotify);
    int UnregisterControlChangeNotify(IntPtr pNotify);
    int GetChannelCount(out uint pnChannelCount);
    int SetMasterVolumeLevel(float fLevelDB, Guid pguidEventContext);
    int SetMasterVolumeLevelScalar(float fLevel, Guid pguidEventContext);
    int GetMasterVolumeLevel(out float pfLevelDB);
    int GetMasterVolumeLevelScalar(out float pfLevel);
    int SetChannelVolumeLevel(uint nChannel, float fLevelDB, Guid pguidEventContext);
    int SetChannelVolumeLevelScalar(uint nChannel, float fLevel, Guid pguidEventContext);
    int GetChannelVolumeLevel(uint nChannel, out float pfLevelDB);
    int GetChannelVolumeLevelScalar(uint nChannel, out float pfLevel);
    int SetMute([MarshalAs(UnmanagedType.Bool)] bool bMute, Guid pguidEventContext);
    int GetMute([MarshalAs(UnmanagedType.Bool)] out bool pbMute);
}

[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface ICompanioMicDevice {
    int Activate(ref Guid id, int clsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);
}

[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface ICompanioMicDeviceEnumerator {
    int EnumAudioEndpoints(int dataFlow, int dwStateMask, out IntPtr ppDevices);
    int GetDefaultAudioEndpoint(int dataFlow, int role, out ICompanioMicDevice ppDevice);
}

[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
public class CompanioMicDeviceEnumeratorComObject { }

public class CompanioMicAudio {
    private static ICompanioMicEndpointVolume GetCaptureEndpoint() {
        var enumerator = (ICompanioMicDeviceEnumerator)(new CompanioMicDeviceEnumeratorComObject());
        ICompanioMicDevice dev = null;
        // dataFlow = 1 (eCapture), role = 0 (eConsole)
        enumerator.GetDefaultAudioEndpoint(1, 0, out dev);
        if (dev == null) throw new InvalidOperationException("No default capture audio device found.");
        var iid = typeof(ICompanioMicEndpointVolume).GUID;
        object epv;
        dev.Activate(ref iid, 23, IntPtr.Zero, out epv);
        return (ICompanioMicEndpointVolume)epv;
    }

    public static bool GetMute() {
        var ep = GetCaptureEndpoint();
        bool mute;
        ep.GetMute(out mute);
        return mute;
    }

    public static void SetMute(bool mute) {
        var ep = GetCaptureEndpoint();
        ep.SetMute(mute, Guid.Empty);
    }
}
'@
}
`;

const AUDIO_ROUTER_SCRIPT = `
if (-not ('CompanioAudioRouter' -as [type])) {
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

[StructLayout(LayoutKind.Sequential, Pack = 4)]
public struct CompanioRouterPropertyKey {
    public Guid fmtid;
    public uint pid;
}

[StructLayout(LayoutKind.Sequential)]
public struct CompanioRouterPropVariant {
    public ushort vt;
    public ushort wReserved1;
    public ushort wReserved2;
    public ushort wReserved3;
    public IntPtr ptr;
    public IntPtr ptr2;
}

[Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface ICompanioRouterPropertyStore {
    int GetCount(out uint cProps);
    int GetAt(uint iProp, out CompanioRouterPropertyKey pkey);
    int GetValue(ref CompanioRouterPropertyKey key, out CompanioRouterPropVariant pv);
}

[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface ICompanioRouterDevice {
    int Activate(ref Guid id, int clsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);
    int OpenPropertyStore(int stgmAccess, out ICompanioRouterPropertyStore ppProperties);
    int GetId([MarshalAs(UnmanagedType.LPWStr)] out string ppstrId);
    int GetState(out uint pdwState);
}

[Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface ICompanioRouterDeviceCollection {
    int GetCount(out uint pcDevices);
    int Item(uint nDevice, out ICompanioRouterDevice ppDevice);
}

[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface ICompanioRouterDeviceEnumerator {
    int EnumAudioEndpoints(int dataFlow, int dwStateMask, out ICompanioRouterDeviceCollection ppDevices);
    int GetDefaultAudioEndpoint(int dataFlow, int role, out ICompanioRouterDevice ppDevice);
}

[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
public class CompanioRouterDeviceEnumeratorComObject { }

[Guid("F8679F50-850A-41CF-9C72-430F290290C8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface ICompanioPolicyConfig {
    [PreserveSig] int GetMixFormat(string pszDeviceName, IntPtr ppFormat);
    [PreserveSig] int GetDeviceFormat(string pszDeviceName, bool bDefault, IntPtr ppFormat);
    [PreserveSig] int ResetDeviceFormat(string pszDeviceName);
    [PreserveSig] int SetDeviceFormat(string pszDeviceName, IntPtr pEndpointFormat, IntPtr MixFormat);
    [PreserveSig] int GetProcessingPeriod(string pszDeviceName, bool bDefault, IntPtr pmftDefaultPeriod, IntPtr pmftMinimumPeriod);
    [PreserveSig] int SetProcessingPeriod(string pszDeviceName, IntPtr pmftPeriod);
    [PreserveSig] int GetShareMode(string pszDeviceName, IntPtr pMode);
    [PreserveSig] int SetShareMode(string pszDeviceName, IntPtr mode);
    [PreserveSig] int GetPropertyValue(string pszDeviceName, bool bFxStore, IntPtr key, IntPtr pv);
    [PreserveSig] int SetPropertyValue(string pszDeviceName, bool bFxStore, IntPtr key, IntPtr pv);
    [PreserveSig] int SetDefaultEndpoint([MarshalAs(UnmanagedType.LPWStr)] string wszDeviceId, int eRole);
    [PreserveSig] int SetEndpointVisibility(string pszDeviceName, bool bVisible);
}

[ComImport, Guid("870AF99C-171D-4F9E-AF0D-E63DF40C2BC9")]
public class CompanioPolicyConfigComObject { }

public class CompanioAudioDeviceInfo {
    public string id { get; set; }
    public string name { get; set; }
    public bool isDefault { get; set; }
}

public class CompanioAudioRouter {
    [DllImport("ole32.dll")]
    private static extern int PropVariantClear(ref CompanioRouterPropVariant pvar);

    private static readonly CompanioRouterPropertyKey PKEY_Device_FriendlyName = new CompanioRouterPropertyKey {
        fmtid = new Guid("A45C254E-DF1C-4EFD-8020-67D146A850E0"),
        pid = 14
    };

    public static string GetDefaultDeviceId() {
        var enumerator = (ICompanioRouterDeviceEnumerator)(new CompanioRouterDeviceEnumeratorComObject());
        ICompanioRouterDevice defaultDev = null;
        try {
            enumerator.GetDefaultAudioEndpoint(0, 0, out defaultDev);
            if (defaultDev == null) return "";
            string id;
            defaultDev.GetId(out id);
            return id ?? "";
        } catch {
            return "";
        }
    }

    public static CompanioAudioDeviceInfo[] ListPlaybackDevices() {
        var enumerator = (ICompanioRouterDeviceEnumerator)(new CompanioRouterDeviceEnumeratorComObject());
        string defaultId = GetDefaultDeviceId();
        ICompanioRouterDeviceCollection col;
        // dataFlow = 0 (eRender), dwStateMask = 1 (DEVICE_STATE_ACTIVE)
        enumerator.EnumAudioEndpoints(0, 1, out col);
        uint count = 0;
        col.GetCount(out count);
        var list = new List<CompanioAudioDeviceInfo>();
        for (uint i = 0; i < count; i++) {
            ICompanioRouterDevice dev;
            col.Item(i, out dev);
            if (dev == null) continue;
            string id;
            dev.GetId(out id);
            string name = id ?? "";
            try {
                ICompanioRouterPropertyStore store;
                dev.OpenPropertyStore(0, out store);
                var key = PKEY_Device_FriendlyName;
                CompanioRouterPropVariant pv;
                store.GetValue(ref key, out pv);
                try {
                    if (pv.vt == 31 && pv.ptr != IntPtr.Zero) {
                        name = Marshal.PtrToStringUni(pv.ptr) ?? name;
                    }
                } finally {
                    PropVariantClear(ref pv);
                }
            } catch {
                // Keep device ID fallback if friendly name property cannot be read.
            }
            list.Add(new CompanioAudioDeviceInfo {
                id = id ?? "",
                name = name,
                isDefault = !string.IsNullOrEmpty(defaultId) && string.Equals(id, defaultId, StringComparison.OrdinalIgnoreCase)
            });
        }
        return list.ToArray();
    }

    public static void SetDefaultEndpoint(string deviceId) {
        var policy = (ICompanioPolicyConfig)(new CompanioPolicyConfigComObject());
        for (int role = 0; role <= 2; role++) {
            int hr = policy.SetDefaultEndpoint(deviceId, role);
            if (hr != 0) Marshal.ThrowExceptionForHR(hr);
        }
    }
}
'@
}
`;

function toBase64Utf8(value) {
  return Buffer.from(String(value), 'utf8').toString('base64');
}

class SystemToggles {
  constructor({ execute = runPowerShell } = {}) {
    this.execute = execute;
  }

  async setNightLight(enabled) {
    if (typeof enabled !== 'boolean') {
      return { success: false, verified: false, error: 'Night Light value must be a boolean (true or false).' };
    }
    const targetLiteral = enabled ? '$true' : '$false';
    const script = `
$targetOn = ${targetLiteral}
$regPath = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\CloudStore\\Store\\DefaultAccount\\Current\\default$windows.data.bluelightreduction.bluelightreductionstate\\windows.data.bluelightreduction.bluelightreductionstate'
try {
  $item = Get-ItemProperty -LiteralPath $regPath -Name Data -ErrorAction Stop
  [byte[]]$bytes = $item.Data
  if ($null -eq $bytes -or $bytes.Length -lt 25 -or $bytes[0] -ne 0x43 -or $bytes[1] -ne 0x42) {
    Write-Output 'ERROR|SCHEMA|Unexpected Windows Night Light registry format.'
    return
  }
  $modeByte = $bytes[18]
  if ($modeByte -ne 0x13 -and $modeByte -ne 0x15) {
    Write-Output 'ERROR|SCHEMA|Windows Night Light schema differs on this build; cannot toggle safely.'
    return
  }
  $isOn = ($modeByte -eq 0x15 -and $bytes[23] -eq 0x10 -and $bytes[24] -eq 0x00)
  if ($isOn -eq $targetOn) {
    Write-Output ("OK|UNCHANGED|" + $isOn.ToString().ToLowerInvariant())
    return
  }
  if ($targetOn) {
    $new = New-Object byte[] ($bytes.Length + 2)
    [Array]::Copy($bytes, 0, $new, 0, 23)
    $new[18] = 0x15
    $new[23] = 0x10
    $new[24] = 0x00
    [Array]::Copy($bytes, 23, $new, 25, $bytes.Length - 23)
  } else {
    if ($bytes[23] -ne 0x10 -or $bytes[24] -ne 0x00 -or $bytes.Length -lt 27) {
      Write-Output 'ERROR|SCHEMA|Windows Night Light state bytes do not match the expected layout.'
      return
    }
    $new = New-Object byte[] ($bytes.Length - 2)
    [Array]::Copy($bytes, 0, $new, 0, 23)
    $new[18] = 0x13
    [Array]::Copy($bytes, 25, $new, 23, $bytes.Length - 25)
  }
  for ($i = 10; $i -lt 15; $i++) {
    if ($new[$i] -ne 0xff) {
      $new[$i] = [byte]($new[$i] + 1)
      break
    }
  }
  Set-ItemProperty -LiteralPath $regPath -Name Data -Value ([byte[]]$new) -Type Binary -ErrorAction Stop
  $verifyItem = Get-ItemProperty -LiteralPath $regPath -Name Data -ErrorAction Stop
  [byte[]]$after = $verifyItem.Data
  $afterOn = ($after.Length -ge 25 -and $after[18] -eq 0x15 -and $after[23] -eq 0x10 -and $after[24] -eq 0x00)
  if ($afterOn -eq $targetOn) {
    Write-Output ("OK|CHANGED|" + $afterOn.ToString().ToLowerInvariant())
  } else {
    Write-Output ("ERROR|VERIFY|Night Light readback did not match requested state (" + $afterOn.ToString().ToLowerInvariant() + ").")
  }
} catch {
  Write-Output ("ERROR|ACCESS|" + $_.Exception.Message)
}
`;
    try {
      const { stdout } = await this.execute(script);
      const line = String(stdout || '').trim().split(/\r?\n/).pop() || '';
      const okMatch = line.match(/^OK\|(UNCHANGED|CHANGED)\|(true|false)$/i);
      if (okMatch) {
        const actual = okMatch[2].toLowerCase() === 'true';
        const verified = actual === enabled;
        return {
          success: verified,
          verified,
          enabled: actual,
          message: verified ? `Night Light turned ${actual ? 'on' : 'off'}.` : 'Night Light state could not be verified.'
        };
      }
      const errMatch = line.match(/^ERROR\|([A-Z]+)\|(.+)$/);
      const reason = errMatch ? errMatch[2].trim() : 'Windows Night Light could not be updated.';
      return { success: false, verified: false, error: reason };
    } catch (err) {
      return { success: false, verified: false, error: err?.message || 'Could not update Night Light.' };
    }
  }

  async setFocusAssist(mode) {
    if (typeof mode !== 'string') {
      return { success: false, verified: false, error: 'Focus Assist mode must be "off", "priority", or "alarms".' };
    }
    const normalized = mode.trim().toLowerCase();
    if (!FOCUS_MODES.has(normalized)) {
      return { success: false, verified: false, error: 'Focus Assist mode must be "off", "priority", or "alarms".' };
    }
    const modeB64 = toBase64Utf8(normalized);
    const script = `
$mode = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${modeB64}'))
$build = [Environment]::OSVersion.Version.Build
$qhPath = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\QuietHours'
if ($build -ge 22000) {
  Start-Process 'ms-settings:quiethours' | Out-Null
  Write-Output 'HANDOFF|Windows 11 restricts direct Focus Assist CloudStore writes; opened Focus settings.'
  return
}
try {
  if (-not (Test-Path -LiteralPath $qhPath)) {
    Start-Process 'ms-settings:quiethours' | Out-Null
    Write-Output 'HANDOFF|Quiet Hours registry key is unavailable; opened Focus settings.'
    return
  }
  $enabledVal = if ($mode -eq 'off') { 0 } else { 1 }
  New-ItemProperty -LiteralPath $qhPath -Name 'Enabled' -PropertyType DWord -Value $enabledVal -Force -ErrorAction Stop | Out-Null
  $read = (Get-ItemProperty -LiteralPath $qhPath -Name 'Enabled' -ErrorAction Stop).Enabled
  if ([int]$read -eq $enabledVal) {
    Write-Output ("OK|" + $mode)
  } else {
    Write-Output 'ERROR|Focus Assist preference readback did not match.'
  }
} catch {
  Start-Process 'ms-settings:quiethours' | Out-Null
  Write-Output 'HANDOFF|Windows restricted direct Focus Assist changes; opened Focus settings.'
}
`;
    try {
      const { stdout } = await this.execute(script);
      const line = String(stdout || '').trim().split(/\r?\n/).pop() || '';
      if (line.startsWith('OK|')) {
        const applied = line.slice(3).trim().toLowerCase();
        const verified = applied === normalized;
        return {
          success: verified,
          verified,
          mode: applied,
          message: verified ? `Focus Assist set to ${applied}.` : 'Focus Assist change could not be verified.'
        };
      }
      if (line.startsWith('HANDOFF|')) {
        const message = line.slice(8).trim();
        return {
          success: true,
          verified: false,
          handoffOnly: true,
          mode: normalized,
          message
        };
      }
      const errText = line.startsWith('ERROR|') ? line.slice(6).trim() : 'Could not update Focus Assist.';
      return { success: false, verified: false, error: errText };
    } catch (err) {
      return { success: false, verified: false, error: err?.message || 'Could not update Focus Assist.' };
    }
  }

  async setMicMute(mute) {
    if (typeof mute !== 'boolean') {
      return { success: false, verified: false, error: 'Microphone mute value must be a boolean (true or false).' };
    }
    const muteLiteral = mute ? '$true' : '$false';
    const script = `${MIC_AUDIO_SCRIPT}
[CompanioMicAudio]::SetMute(${muteLiteral})
$m = [CompanioMicAudio]::GetMute()
Write-Output "$m"
`;
    try {
      const { stdout } = await this.execute(script);
      const response = String(stdout || '').trim().toLowerCase();
      if (response !== 'true' && response !== 'false') {
        return { success: false, verified: false, error: 'Windows microphone mute status could not be read.' };
      }
      const actual = response === 'true';
      const verified = actual === mute;
      return {
        success: verified,
        verified,
        muted: actual,
        message: verified ? (actual ? 'Microphone muted.' : 'Microphone unmuted.') : undefined,
        error: verified ? undefined : 'Microphone mute state does not match the requested value.'
      };
    } catch (err) {
      return { success: false, verified: false, error: err?.message || 'Failed to update microphone mute state.' };
    }
  }

  async listAudioDevices() {
    const script = `${AUDIO_ROUTER_SCRIPT}
$devices = [CompanioAudioRouter]::ListPlaybackDevices()
ConvertTo-Json -InputObject @($devices) -Compress -Depth 3
`;
    try {
      const { stdout } = await this.execute(script);
      const trimmed = String(stdout || '').trim();
      if (!trimmed) {
        return { success: true, verified: true, devices: [] };
      }
      const parsed = JSON.parse(trimmed);
      const arr = Array.isArray(parsed) ? parsed : [parsed];
      const devices = arr
        .filter((entry) => entry && typeof entry === 'object' && entry.id)
        .map((entry) => ({
          id: String(entry.id),
          name: String(entry.name || entry.id),
          isDefault: Boolean(entry.isDefault)
        }));
      return { success: true, verified: true, devices };
    } catch (err) {
      return { success: false, verified: false, devices: [], error: err?.message || 'Failed to list audio playback devices.' };
    }
  }

  async setAudioOutputDevice(name) {
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 256) {
      return { success: false, verified: false, error: 'Provide a valid audio output device name.' };
    }
    const query = name.trim();
    const wanted = query.toLowerCase();

    const listed = await this.listAudioDevices();
    if (!listed.success) {
      return { success: false, verified: false, error: listed.error || 'Could not enumerate audio output devices.' };
    }

    const exact = listed.devices.filter((d) => d.name.toLowerCase() === wanted || d.id.toLowerCase() === wanted);
    const matches = exact.length > 0
      ? exact
      : listed.devices.filter((d) => d.name.toLowerCase().includes(wanted));

    if (matches.length === 0) {
      return {
        success: false,
        verified: false,
        error: `No active audio output device matched "${query}".`,
        devices: listed.devices
      };
    }
    if (matches.length > 1) {
      return {
        success: false,
        verified: false,
        ambiguous: true,
        error: `Multiple audio output devices matched "${query}": ${matches.map((m) => m.name).join(', ')}.`,
        matches: matches.map((m) => m.name)
      };
    }

    const target = matches[0];
    const idB64 = toBase64Utf8(target.id);
    const script = `${AUDIO_ROUTER_SCRIPT}
$targetId = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${idB64}'))
[CompanioAudioRouter]::SetDefaultEndpoint($targetId)
$after = [CompanioAudioRouter]::GetDefaultDeviceId()
Write-Output "$after"
`;
    try {
      const { stdout } = await this.execute(script);
      const afterId = String(stdout || '').trim();
      const verified = afterId.toLowerCase() === target.id.toLowerCase();
      return {
        success: verified,
        verified,
        device: target,
        message: verified ? `Switched audio output to ${target.name}.` : undefined,
        error: verified ? undefined : 'Audio output device change could not be verified.'
      };
    } catch (err) {
      return { success: false, verified: false, error: err?.message || 'Failed to switch audio output device.' };
    }
  }

  async powerAction(action, confirm) {
    if (typeof action !== 'string') {
      return { success: false, verified: false, error: 'Power action must be sleep, hibernate, restart, or shutdown.' };
    }
    const normalized = action.trim().toLowerCase();
    const spec = Object.prototype.hasOwnProperty.call(POWER_COMMANDS, normalized)
      ? POWER_COMMANDS[normalized]
      : null;
    if (!spec) {
      return { success: false, verified: false, error: 'Power action must be sleep, hibernate, restart, or shutdown.' };
    }
    if (typeof confirm !== 'function') {
      return { success: false, cancelled: true, verified: false, error: 'Confirmation is required before running a power action.' };
    }

    const title = `Confirm ${normalized}`;
    const approved = await confirm(title, `Are you sure you want to ${spec.label}?`);
    if (!approved) {
      return { success: false, cancelled: true, verified: false, error: 'Cancelled.' };
    }

    try {
      const { stdout } = await this.execute(spec.script);
      const line = String(stdout || '').trim().split(/\r?\n/).pop() || '';
      const ok = line === `OK|${normalized}`;
      return {
        success: ok,
        verified: ok,
        handoffOnly: ok,
        action: normalized,
        message: ok ? `Initiated ${normalized}.` : undefined,
        error: ok ? undefined : `Could not confirm ${normalized} command.`
      };
    } catch (err) {
      return { success: false, verified: false, error: err?.message || `Failed to run ${normalized}.` };
    }
  }
}

module.exports = {
  SystemToggles,
  FOCUS_MODES,
  POWER_COMMANDS,
  MIC_AUDIO_SCRIPT,
  AUDIO_ROUTER_SCRIPT
};
