// YouTube link handling for the music bot (IFrame Player).
//
// The server never touches YouTube's media. A pasted link is reduced
// to an 11-character video id and checked against YouTube's public
// oEmbed endpoint, which also returns the title and fails (401/404)
// for videos that are private, removed or not embeddable. Every
// listener's browser then plays the video in YouTube's own IFrame
// player; the server only keeps the queue and the playback clock
// (lib/musicQueue.js) so the room stays in sync.
//
// `fetchImpl` is injectable so tests never call the real network.
// Any failure throws a YouTubeUnavailableError (.code
// 'YOUTUBE_UNAVAILABLE'); the route turns that into a 502.

const OEMBED_TIMEOUT_MS = 8_000;
const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
  'www.youtu.be'
]);

class YouTubeUnavailableError extends Error {
  constructor(reason) {
    super(`YouTube video unavailable: ${reason}`);
    this.name = 'YouTubeUnavailableError';
    this.code = 'YOUTUBE_UNAVAILABLE';
    this.reason = reason;
  }
}

// The 11-character video id of a YouTube link, or null. Handles
// watch?v=, youtu.be/<id>, /shorts/, /embed/, /live/ and /v/ forms.
const parseVideoId = (raw) => {
  if (typeof raw !== 'string') return null;
  let url;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  const host = url.hostname.toLowerCase();
  if (!YOUTUBE_HOSTS.has(host)) return null;
  let id = null;
  if (host === 'youtu.be' || host === 'www.youtu.be') {
    id = url.pathname.split('/')[1];
  } else if (url.pathname === '/watch') {
    id = url.searchParams.get('v');
  } else {
    const m = url.pathname.match(/^\/(?:shorts|embed|live|v)\/([^/]+)/);
    id = m ? m[1] : null;
  }
  return id && VIDEO_ID_RE.test(id) ? id : null;
};

const isYouTubeUrl = (raw) => parseVideoId(raw) !== null;

const canonicalUrl = (videoId) => `https://www.youtube.com/watch?v=${videoId}`;

// Resolve a YouTube link to { videoId, url, title, duration }.
// duration is always null here — oEmbed does not report it; the
// player's own clock handles playback and the panel shows "—".
const resolveYouTube = async (rawUrl, { fetchImpl, timeoutMs = OEMBED_TIMEOUT_MS, log = null } = {}) => {
  const videoId = parseVideoId(rawUrl);
  if (!videoId) throw new YouTubeUnavailableError('not-a-youtube-url');
  const fetchFn = fetchImpl || globalThis.fetch;
  if (typeof fetchFn !== 'function') throw new YouTubeUnavailableError('no-fetch');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res;
  try {
    res = await fetchFn(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(canonicalUrl(videoId))}&format=json`,
      { signal: controller.signal, headers: { accept: 'application/json' } }
    );
  } catch (err) {
    const reason = err?.name === 'AbortError' ? 'timeout' : 'fetch-failed';
    log?.warn?.({ reason }, 'YouTube lookup failed');
    throw new YouTubeUnavailableError(reason);
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) {
    // 401 = embedding disabled / private, 404 = removed or invalid.
    const reason = res.status === 401 ? 'not-embeddable' : `upstream-${res.status}`;
    log?.warn?.({ reason }, 'YouTube lookup failed');
    throw new YouTubeUnavailableError(reason);
  }
  let data;
  try {
    data = await res.json();
  } catch {
    throw new YouTubeUnavailableError('invalid-json');
  }
  const title = typeof data?.title === 'string' && data.title.trim()
    ? data.title.trim().slice(0, 200)
    : 'YouTube video';
  return { videoId, url: canonicalUrl(videoId), title, duration: null };
};

module.exports = {
  OEMBED_TIMEOUT_MS,
  YOUTUBE_HOSTS,
  YouTubeUnavailableError,
  parseVideoId,
  isYouTubeUrl,
  canonicalUrl,
  resolveYouTube
};
