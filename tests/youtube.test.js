// Tests for lib/youtube.js (IFrame Player): link parsing and the
// oEmbed lookup. The network is always stubbed — no test calls YouTube.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseVideoId, isYouTubeUrl, resolveYouTube } = require('../lib/youtube');

const ID = 'dQw4w9WgXcQ';
const okFetch = (body, status = 200) => async () => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body
});

test('parseVideoId reads the id from every YouTube link form', () => {
  for (const url of [
    `https://www.youtube.com/watch?v=${ID}`,
    `https://youtube.com/watch?v=${ID}&t=30s`,
    `https://m.youtube.com/watch?v=${ID}`,
    `https://music.youtube.com/watch?v=${ID}&list=abc`,
    `https://youtu.be/${ID}?si=xyz`,
    `https://www.youtube.com/shorts/${ID}`,
    `https://www.youtube.com/embed/${ID}`,
    `https://www.youtube.com/live/${ID}`
  ]) {
    assert.equal(parseVideoId(url), ID, url);
    assert.equal(isYouTubeUrl(url), true, url);
  }
});

test('parseVideoId rejects other hosts, bad ids and non-links', () => {
  for (const url of [
    'https://youtube.com.evil.example/watch?v=' + ID,
    'https://notyoutube.com/watch?v=' + ID,
    'https://www.youtube.com/watch?v=short',
    'https://www.youtube.com/watch',
    'https://www.youtube.com/feed/trending',
    'https://rr1---sn-abc.googlevideo.com/videoplayback',
    'ftp://www.youtube.com/watch?v=' + ID,
    'not a url',
    '',
    null,
    42
  ]) {
    assert.equal(parseVideoId(url), null, String(url));
  }
});

test('resolveYouTube returns the id, canonical url and the oEmbed title', async () => {
  let called = null;
  const res = await resolveYouTube(`https://youtu.be/${ID}`, {
    fetchImpl: async (u) => { called = u; return okFetch({ title: '  Never Gonna Give You Up  ' })(); }
  });
  assert.deepEqual(res, {
    videoId: ID,
    url: `https://www.youtube.com/watch?v=${ID}`,
    title: 'Never Gonna Give You Up',
    duration: null
  });
  assert.match(called, /^https:\/\/www\.youtube\.com\/oembed\?url=/);
});

test('resolveYouTube falls back to a generic title and caps a long one', async () => {
  const none = await resolveYouTube(`https://youtu.be/${ID}`, { fetchImpl: okFetch({}) });
  assert.equal(none.title, 'YouTube video');
  const long = await resolveYouTube(`https://youtu.be/${ID}`, { fetchImpl: okFetch({ title: 'x'.repeat(500) }) });
  assert.equal(long.title.length, 200);
});

test('resolveYouTube rejects a non-YouTube link without calling the network', async () => {
  let ran = false;
  await assert.rejects(
    resolveYouTube('https://example.com/a.mp3', { fetchImpl: async () => { ran = true; } }),
    { code: 'YOUTUBE_UNAVAILABLE', reason: 'not-a-youtube-url' }
  );
  assert.equal(ran, false);
});

test('oEmbed 401 means not embeddable; other failures are coarse reasons', async () => {
  await assert.rejects(resolveYouTube(`https://youtu.be/${ID}`, { fetchImpl: okFetch({}, 401) }),
    { code: 'YOUTUBE_UNAVAILABLE', reason: 'not-embeddable' });
  await assert.rejects(resolveYouTube(`https://youtu.be/${ID}`, { fetchImpl: okFetch({}, 404) }),
    { code: 'YOUTUBE_UNAVAILABLE', reason: 'upstream-404' });
  await assert.rejects(resolveYouTube(`https://youtu.be/${ID}`, { fetchImpl: async () => { throw new Error('boom'); } }),
    { code: 'YOUTUBE_UNAVAILABLE', reason: 'fetch-failed' });
  await assert.rejects(resolveYouTube(`https://youtu.be/${ID}`, {
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => { throw new Error('bad json'); } })
  }), { code: 'YOUTUBE_UNAVAILABLE', reason: 'invalid-json' });
});

test('a slow lookup times out as YOUTUBE_UNAVAILABLE', async () => {
  const hang = (u, { signal }) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
  });
  await assert.rejects(resolveYouTube(`https://youtu.be/${ID}`, { fetchImpl: hang, timeoutMs: 20 }),
    { code: 'YOUTUBE_UNAVAILABLE', reason: 'timeout' });
});

test('failures log only a coarse reason, never the link', async () => {
  const lines = [];
  const log = { warn: (obj, msg) => lines.push(JSON.stringify([obj, msg])) };
  await assert.rejects(resolveYouTube(`https://youtu.be/${ID}`, { fetchImpl: okFetch({}, 404), log }));
  assert.ok(lines.length > 0);
  assert.equal(lines.join('').includes(ID), false);
});
