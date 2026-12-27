'use strict';
// Finds the first video or playlist on YouTube's public search page, so that
// "play the first video of …" opens it instead of stopping at the results.

const searchUrl = (query, kind) => 'https://www.youtube.com/results?search_query=' + encodeURIComponent(query) +
  '&sp=' + (kind === 'playlist' ? 'EgIQAw%253D%253D' : 'EgIQAQ%253D%253D') + '&hl=en';

const ID = /^[A-Za-z0-9_-]{11}$/;
const LIST = /^[A-Za-z0-9_-]{13,64}$/;

const squash = value => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const channelOf = node => node.videoRenderer?.ownerText?.runs?.[0]?.text ||
  node.lockupViewModel?.metadata?.lockupMetadataViewModel?.metadata?.contentMetadataViewModel?.metadataRows?.[0]?.metadataParts?.[0]?.text?.content || '';

// Returns the watch address for an organic result, or null. Results from a
// channel named in the request come first; `pick` counts from 1.
function firstResult(html, kind, query = '', pick = 1) {
  const match = /ytInitialData\s*=\s*(\{[\s\S]*?\});\s*<\/script>/.exec(String(html || ''));
  if (!match) return null;
  let data;
  try { data = JSON.parse(match[1]); } catch { return null; }
  // Depth first, in page order. Adverts and Shorts shelves are skipped.
  const stack = [data];
  const wanted = squash(query), found = [];
  while (stack.length) {
    const node = stack.pop();
    if (!node || typeof node !== 'object') continue;
    if (Array.isArray(node)) { for (let i = node.length - 1; i >= 0; i--) stack.push(node[i]); continue; }
    if (kind === 'playlist') {
      const list = node.playlistRenderer?.playlistId ||
        (node.lockupViewModel?.contentType === 'LOCKUP_CONTENT_TYPE_PLAYLIST' ? node.lockupViewModel.contentId : '');
      if (LIST.test(list || '')) found.push({ url: 'https://www.youtube.com/playlist?list=' + list, channel: squash(channelOf(node)) });
    } else {
      const video = node.videoRenderer?.videoId ||
        (node.lockupViewModel?.contentType === 'LOCKUP_CONTENT_TYPE_VIDEO' ? node.lockupViewModel.contentId : '');
      if (ID.test(video || '')) found.push({ url: 'https://www.youtube.com/watch?v=' + video, channel: squash(channelOf(node)) });
    }
    const keys = Object.keys(node).filter(key => !/adSlot|promoted|reelShelf|shortsLockup|searchPyv/i.test(key));
    for (let i = keys.length - 1; i >= 0; i--) stack.push(node[keys[i]]);
  }
  const results = [...new Map(found.slice(0, 20).map(item => [item.url, item])).values()];
  const named = item => item.channel.length >= 4 && wanted.includes(item.channel);
  const ordered = [...results.filter(named), ...results.filter(item => !named(item))];
  return ordered[pick - 1]?.url || null;
}

async function findOnYouTube(query, kind, fetchImpl = fetch, pick = 1) {
  try {
    const response = await fetchImpl(searchUrl(query, kind), {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36', 'Accept-Language': 'en-US,en;q=0.8' },
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) return null;
    return firstResult(await response.text(), kind, query, pick);
  } catch { return null; }
}

module.exports = { findOnYouTube, firstResult, searchUrl };
