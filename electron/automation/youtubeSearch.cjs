'use strict';
// Finds the first video or playlist on YouTube's public search page, so that
// "play the first video of …" opens it instead of stopping at the results.

const searchUrl = (query, kind) => 'https://www.youtube.com/results?search_query=' + encodeURIComponent(query) +
  '&sp=' + (kind === 'playlist' ? 'EgIQAw%253D%253D' : 'EgIQAQ%253D%253D') + '&hl=en';

const ID = /^[A-Za-z0-9_-]{11}$/;
const LIST = /^[A-Za-z0-9_-]{13,64}$/;

// Returns the watch address for the first organic result, or null.
function firstResult(html, kind) {
  const match = /ytInitialData\s*=\s*(\{[\s\S]*?\});\s*<\/script>/.exec(String(html || ''));
  if (!match) return null;
  let data;
  try { data = JSON.parse(match[1]); } catch { return null; }
  // Depth first, in page order. Adverts and Shorts shelves are skipped.
  const stack = [data];
  while (stack.length) {
    const node = stack.pop();
    if (!node || typeof node !== 'object') continue;
    if (Array.isArray(node)) { for (let i = node.length - 1; i >= 0; i--) stack.push(node[i]); continue; }
    if (kind === 'playlist') {
      const list = node.playlistRenderer?.playlistId ||
        (node.lockupViewModel?.contentType === 'LOCKUP_CONTENT_TYPE_PLAYLIST' ? node.lockupViewModel.contentId : '');
      if (LIST.test(list || '')) return 'https://www.youtube.com/playlist?list=' + list;
    } else {
      const video = node.videoRenderer?.videoId ||
        (node.lockupViewModel?.contentType === 'LOCKUP_CONTENT_TYPE_VIDEO' ? node.lockupViewModel.contentId : '');
      if (ID.test(video || '')) return 'https://www.youtube.com/watch?v=' + video;
    }
    const keys = Object.keys(node).filter(key => !/adSlot|promoted|reelShelf|shortsLockup|searchPyv/i.test(key));
    for (let i = keys.length - 1; i >= 0; i--) stack.push(node[keys[i]]);
  }
  return null;
}

async function findOnYouTube(query, kind, fetchImpl = fetch) {
  try {
    const response = await fetchImpl(searchUrl(query, kind), {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36', 'Accept-Language': 'en-US,en;q=0.8' },
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) return null;
    return firstResult(await response.text(), kind);
  } catch { return null; }
}

module.exports = { findOnYouTube, firstResult, searchUrl };
