'use strict';
// PDF text through Mozilla's pdf.js, which also reads the two-byte fonts that
// browsers and Google Docs write. Nothing leaves the PC.
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const MAX_PAGES = 40;

async function extractPdf(buffer, maxChars = 12000) {
  const root = path.dirname(require.resolve('pdfjs-dist/package.json'));
  const pdfjs = await import(pathToFileURL(path.join(root, 'legacy', 'build', 'pdf.mjs')).href);
  const task = pdfjs.getDocument({
    data: new Uint8Array(buffer), disableFontFace: true, useSystemFonts: false, verbosity: 0,
    cMapUrl: path.join(root, 'cmaps') + '/', cMapPacked: true, standardFontDataUrl: path.join(root, 'standard_fonts') + '/'
  });
  try {
    const doc = await task.promise;
    let text = '';
    for (let number = 1; number <= Math.min(doc.numPages, MAX_PAGES) && text.length <= maxChars; number++) {
      const content = await (await doc.getPage(number)).getTextContent();
      text += content.items.map(item => (item.str || '') + (item.hasEOL ? '\n' : '')).join('') + '\n';
    }
    return { text: text.replace(/[ \t]+\n/g, '\n').trim(), morePages: doc.numPages > MAX_PAGES };
  } finally {
    await task.destroy();
  }
}

module.exports = { extractPdf };
