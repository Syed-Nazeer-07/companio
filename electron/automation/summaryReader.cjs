'use strict';
// Finds the document the user means ("this PDF", a name, or a recent download)
// and returns its text for a summary.
const { isSensitiveWindow, sanitizeScreenText } = require('./screenContextController.cjs');

const MAX_CHARS = 12000;

/** File names a window title could be showing, most certain first. */
function titleCandidates(title) {
  const named = /([^\\/:*?"<>|]+?\.(?:pdf|docx|txt|md|csv|json|log))(?!\w)/i.exec(title)?.[1].trim();
  const first = String(title).split(/ [-–—] /)[0].replace(/^\*/, '').trim();
  return [...new Set([named, first.length >= 3 ? first : null].filter(Boolean))];
}

async function readForSummary(ask, { documentSkills, screenAwareness, topWindow }) {
  const fail = error => ({ success: false, error });
  const kind = ask?.kind === 'pdf' ? 'pdf' : 'any';
  const options = kind === 'pdf' ? { ext: '.pdf' } : {};
  let names = [];
  if (ask?.target === 'name' && typeof ask.name === 'string') {
    const name = ask.name.slice(0, 200);
    names = kind === 'pdf' && !/\.pdf$/i.test(name) ? [name + '.pdf', name] : [name];
  } else if (ask?.target === 'latest') {
    const found = documentSkills.downloads(ask.when, kind === 'pdf' ? 'pdf' : 'readable');
    if (!found?.length) return fail('I found no ' + (kind === 'pdf' ? 'PDF' : 'document') + ' like that in Downloads.');
    names = [found[0].full];
  } else if (ask?.target === 'active') {
    if (!screenAwareness?.enabled) return fail('To see which file is open, turn on Screen Awareness in Settings, or say the file name.');
    const window = await topWindow();
    if (!window?.windowTitle) return fail('I could not tell which file is open. Say its name instead.');
    if (isSensitiveWindow(window, screenAwareness.excludedApps).sensitive) return fail('That window is private, so I don’t read it.');
    names = titleCandidates(window.windowTitle);
    // A title is a guess, so only a whole file name may match it.
    options.exact = true;
  }
  let problem = 'I could not find that file in your folders.';
  for (const name of names) {
    const result = await documentSkills.readDocument(name, options);
    if (!result.success) { problem = result.error || problem; continue; }
    const text = sanitizeScreenText(result.text || '', MAX_CHARS).text;
    return { success: true, name: result.name, text, truncated: result.truncated === true, message: text ? undefined : result.message };
  }
  return fail(ask?.target === 'active' ? 'I could not find the open file in your folders. Say its name instead.' : problem);
}

module.exports = { readForSummary, titleCandidates };
