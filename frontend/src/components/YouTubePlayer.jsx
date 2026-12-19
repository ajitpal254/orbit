// YouTube IFrame player for the music bot. Every client renders one
// while a YouTube track is now-playing; the server's music-state
// (track, playing flag, position) is the clock, so this component
// only follows it: load the video, play/pause, and seek when the
// local player drifts more than DRIFT_SECONDS from the room.
//
// Only the DJ reports back: when the video ends or cannot play, the
// DJ's client asks the server to advance (onEnded / onError), the
// same way the radio path does.
import React, { useEffect, useRef, useState } from 'react';
import { loadYouTubeApi } from '../youtubeApi';

const DRIFT_SECONDS = 2;
// YT.PlayerState values (stable API constants).
const STATE_ENDED = 0;
const STATE_PLAYING = 1;

export default function YouTubePlayer({ track, playing, position, volume, muted, deafened, isDj, onEnded, onError }) {
  const hostRef = useRef(null);
  const playerRef = useRef(null);
  const readyRef = useRef(false);
  const latest = useRef({});
  const [blocked, setBlocked] = useState(false);
  const [failed, setFailed] = useState('');
  latest.current = { track, playing, position, volume, muted, deafened, isDj, onEnded, onError };

  // Push the current room state into the player.
  const sync = () => {
    const p = playerRef.current;
    const { track: t, playing: shouldPlay, position: pos } = latest.current;
    if (!p || !readyRef.current || !t) return;
    p.setVolume(Math.round((latest.current.volume ?? 1) * 100));
    if (latest.current.muted || latest.current.deafened) p.mute(); else p.unMute();
    const loaded = p.getVideoData?.().video_id;
    if (loaded !== t.videoId) {
      setFailed('');
      if (shouldPlay) p.loadVideoById({ videoId: t.videoId, startSeconds: pos || 0 });
      else p.cueVideoById({ videoId: t.videoId, startSeconds: pos || 0 });
      return;
    }
    if (Math.abs((p.getCurrentTime?.() || 0) - (pos || 0)) > DRIFT_SECONDS) p.seekTo(pos || 0, true);
    if (shouldPlay) p.playVideo(); else p.pauseVideo();
  };

  useEffect(() => {
    let cancelled = false;
    loadYouTubeApi().then((YT) => {
      if (cancelled || !hostRef.current) return;
      playerRef.current = new YT.Player(hostRef.current, {
        width: '100%',
        height: '100%',
        host: 'https://www.youtube-nocookie.com',
        playerVars: { controls: 0, disablekb: 1, playsinline: 1, rel: 0, origin: window.location.origin },
        events: {
          onReady: () => { readyRef.current = true; sync(); },
          onStateChange: (e) => {
            if (e.data === STATE_PLAYING) setBlocked(false);
            if (e.data === STATE_ENDED && latest.current.isDj) latest.current.onEnded?.();
          },
          onError: () => {
            setFailed('This video can’t be played here.');
            if (latest.current.isDj) latest.current.onError?.();
          }
        }
      });
    }).catch(() => setFailed('Couldn’t load the YouTube player.'));
    return () => {
      cancelled = true;
      readyRef.current = false;
      try { playerRef.current?.destroy(); } catch { /* player already gone */ }
      playerRef.current = null;
    };
  }, []);

  useEffect(() => {
    sync();
    if (!playing) { setBlocked(false); return undefined; }
    // Browsers may refuse unmuted autoplay for a listener who has not
    // interacted yet: if playback has not started shortly after the
    // room says play, offer a tap instead of staying silent.
    const timer = setTimeout(() => {
      const p = playerRef.current;
      if (p && readyRef.current && latest.current.playing && p.getPlayerState?.() !== STATE_PLAYING) setBlocked(true);
    }, 1500);
    return () => clearTimeout(timer);
  }, [track?.id, track?.videoId, playing, position, volume, muted, deafened]);

  return (
    <div className="yt-player" aria-label={`YouTube player: ${track?.title || ''}`}>
      <div ref={hostRef} />
      {blocked && (
        <button className="btn btn-primary btn-small yt-player-tap" onClick={() => { playerRef.current?.playVideo(); }}>
          Tap to play music
        </button>
      )}
      {failed && <p className="error yt-player-error" role="alert">{failed}</p>}
    </div>
  );
}
