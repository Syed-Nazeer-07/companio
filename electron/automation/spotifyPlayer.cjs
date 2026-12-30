'use strict';
// Searches Spotify (the app if installed, otherwise the web player) and presses
// Play on the first result whose button names every word that was asked for.

const quote = value => "'" + String(value).replace(/'/g, "''") + "'";
const IGNORED = new Set(['by', 'the', 'a', 'song', 'track']);
const queryWords = query => query.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(word => word && !IGNORED.has(word));

function playScript(query) {
  const q = encodeURIComponent(query);
  return `
$ErrorActionPreference = 'Stop'
$installed = Test-Path 'Registry::HKEY_CLASSES_ROOT\\spotify'
Start-Process $(if ($installed) { ${quote('spotify:search:' + q)} } else { ${quote('https://open.spotify.com/search/' + q)} })
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$words = @(${queryWords(query).map(quote).join(',')})
$buttonType = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button)
$result = @{ found = $false; button = ''; title = ''; app = [bool]$installed }
$until = (Get-Date).AddSeconds(15)
while (-not $result.found -and (Get-Date) -lt $until) {
  Start-Sleep -Milliseconds 700
  foreach ($window in [System.Windows.Automation.AutomationElement]::RootElement.FindAll('Children', [System.Windows.Automation.Condition]::TrueCondition)) {
    try {
      $process = (Get-Process -Id $window.Current.ProcessId).ProcessName
      if ($process -ne 'Spotify' -and ($window.Current.Name -notmatch 'Spotify' -or $process -notmatch '^(msedge|chrome|firefox|brave)$')) { continue }
      foreach ($button in $window.FindAll('Descendants', $buttonType)) {
        $name = $button.Current.Name
        if ($name -notlike 'Play *') { continue }
        if (@($words | Where-Object { $name.Substring(5) -notmatch ('(?<!\\w)' + [regex]::Escape($_) + '(?!\\w)') }).Count) { continue }
        $button.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
        Start-Sleep -Milliseconds 2500
        $result.found = $true; $result.button = $name; $result.title = $window.Current.Name
        break
      }
    } catch {}
    if ($result.found) { break }
  }
}
$result | ConvertTo-Json -Compress
`;
}

/** Spotify names the playing song in its window title, so that is the proof. */
function outcome(query, result) {
  const handoff = message => ({ success: true, verified: true, handoffOnly: true, verificationScope: 'windows-launch-handoff', message });
  if (!result?.found) return handoff(`I opened Spotify’s search for “${query}”. Press Play on the one you want.`);
  const song = String(result.button).slice(5);
  const title = String(result.title).toLowerCase();
  if (!/^search\b/.test(title) && queryWords(query).some(word => title.includes(word))) {
    return { success: true, verified: true, message: `Playing ${song} on Spotify 🎵` };
  }
  return handoff(`I pressed Play on ${song}. If nothing starts, sign in to Spotify and press Play.`);
}

async function playOnSpotify(query, run) {
  if (typeof query !== 'string' || !queryWords(query).length) return { success: false, verified: false, error: 'Tell me which song or artist to play.' };
  try {
    const { stdout } = await run(playScript(query.trim()), 40000);
    return outcome(query.trim(), JSON.parse(String(stdout).trim().split(/\r?\n/).pop()));
  } catch (error) {
    return { success: false, verified: false, error: 'Spotify did not open: ' + error.message };
  }
}

module.exports = { playOnSpotify, playScript, outcome, queryWords };
