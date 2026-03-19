"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import Script from "next/script";

// ─── Types ───────────────────────────────────────────────────────────────────

interface SpotifyTrack {
  id: string;
  name: string;
  artist: string;
  album: string;
  duration_ms: number;
  spotifyUrl: string;
}

interface SpotifyPlaylist {
  id: string;
  name: string;
  description: string;
  owner: string;
  image: string | null;
  total: number;
  tracks: SpotifyTrack[];
}

interface ConvertedTrack {
  spotify: SpotifyTrack;
  appleMusicId: string | null;
  appleMusicUrl: string | null;
  status: "matched" | "not_found";
}

interface ConversionResult {
  playlistId: string;
  playlistUrl: string;
  matched: number;
  notFound: number;
  tracks: ConvertedTrack[];
}

type Step = "input" | "preview" | "converting" | "done" | "error";

declare global {
  interface Window {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    MusicKit: any;
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function formatDuration(ms: number) {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

// ─── Main Component ──────────────────────────────────────────────────────────

export default function Home() {
  const [url, setUrl] = useState("");
  const [step, setStep] = useState<Step>("input");
  const [playlist, setPlaylist] = useState<SpotifyPlaylist | null>(null);
  const [result, setResult] = useState<ConversionResult | null>(null);
  const [error, setError] = useState("");
  const [progress, setProgress] = useState({ current: 0, total: 0, label: "" });
  const [mkReady, setMkReady] = useState(false);
  const musicKitRef = useRef<unknown>(null);

  // Initialize MusicKit once the script loads
  const initMusicKit = useCallback(async () => {
    if (!window.MusicKit) return;
    try {
      const res = await fetch("/api/apple/token");
      const data = await res.json();
      if (data.error) throw new Error(data.error);

      await window.MusicKit.configure({
        developerToken: data.token,
        app: { name: "Spotify → Apple Music", build: "1.0.0" },
      });
      musicKitRef.current = window.MusicKit.getInstance();
      setMkReady(true);
    } catch (e) {
      console.error("MusicKit init error:", e);
    }
  }, []);

  // Fetch Spotify playlist
  async function fetchPlaylist() {
    if (!url.trim()) return;
    setError("");
    setStep("input");
    setProgress({ current: 0, total: 0, label: "Fetching playlist…" });

    try {
      const res = await fetch(`/api/spotify/playlist?url=${encodeURIComponent(url.trim())}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to fetch playlist");
      setPlaylist(data);
      setStep("preview");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unknown error");
      setStep("error");
    }
  }

  // Authorise with Apple Music and run the conversion
  async function startConversion() {
    if (!musicKitRef.current || !playlist) return;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const music = musicKitRef.current as any;

    setStep("converting");
    setError("");

    try {
      // 1. Authorize user with Apple Music
      setProgress({ current: 0, total: playlist.tracks.length, label: "Authorizing with Apple Music…" });
      await music.authorize();

      const storefront = music.storefrontId ?? "us";

      // 2. Search for each track
      const converted: ConvertedTrack[] = [];
      for (let i = 0; i < playlist.tracks.length; i++) {
        const track = playlist.tracks[i];
        setProgress({
          current: i + 1,
          total: playlist.tracks.length,
          label: `Searching: ${track.name}`,
        });

        try {
          const query = encodeURIComponent(`${track.name} ${track.artist}`);
          const resp = await music.api.music(
            `/v1/catalog/${storefront}/search`,
            { term: query, types: "songs", limit: 5 }
          );

          const songs = resp?.data?.results?.songs?.data ?? [];
          if (songs.length > 0) {
            const song = songs[0];
            converted.push({
              spotify: track,
              appleMusicId: song.id,
              appleMusicUrl: song.attributes?.url ?? null,
              status: "matched",
            });
          } else {
            converted.push({ spotify: track, appleMusicId: null, appleMusicUrl: null, status: "not_found" });
          }
        } catch {
          converted.push({ spotify: track, appleMusicId: null, appleMusicUrl: null, status: "not_found" });
        }

        // Small delay to stay under rate limits
        if (i < playlist.tracks.length - 1) await sleep(80);
      }

      // 3. Create the playlist
      setProgress({ current: playlist.tracks.length, total: playlist.tracks.length, label: "Creating Apple Music playlist…" });

      const matchedIds = converted
        .filter((t) => t.status === "matched" && t.appleMusicId)
        .map((t) => ({ id: t.appleMusicId!, type: "songs" }));

      const createRes = await music.api.music(
        "/v1/me/library/playlists",
        {},
        {
          fetchOptions: {
            method: "POST",
            body: JSON.stringify({
              attributes: {
                name: playlist.name,
                description: playlist.description
                  ? `${playlist.description} (imported from Spotify)`
                  : "Imported from Spotify",
              },
              relationships: {
                tracks: { data: matchedIds },
              },
            }),
          },
        }
      );

      const createdPlaylist = createRes?.data?.data?.[0];
      const playlistId: string = createdPlaylist?.id ?? "";

      setResult({
        playlistId,
        playlistUrl: `https://music.apple.com/library/playlist/${playlistId}`,
        matched: converted.filter((t) => t.status === "matched").length,
        notFound: converted.filter((t) => t.status === "not_found").length,
        tracks: converted,
      });
      setStep("done");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Conversion failed");
      setStep("error");
    }
  }

  function reset() {
    setUrl("");
    setStep("input");
    setPlaylist(null);
    setResult(null);
    setError("");
    setProgress({ current: 0, total: 0, label: "" });
  }

  // Prevent accidental form submission on Enter in URL field
  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") fetchPlaylist();
  }

  const progressPct =
    progress.total > 0 ? Math.round((progress.current / progress.total) * 100) : 0;

  return (
    <>
      <Script
        src="https://js-cdn.music.apple.com/musickit/v3/musickit.js"
        strategy="afterInteractive"
        onLoad={initMusicKit}
      />

      <div className="min-h-screen bg-gradient-to-br from-green-950 via-zinc-900 to-pink-950 flex flex-col items-center justify-center px-4 py-12">
        {/* Header */}
        <div className="mb-8 text-center">
          <div className="flex items-center justify-center gap-3 mb-3">
            <span className="text-4xl">🎵</span>
            <span className="text-white text-3xl font-bold tracking-tight">→</span>
            <span className="text-4xl">🍎</span>
          </div>
          <h1 className="text-3xl font-bold text-white tracking-tight">Spotify → Apple Music</h1>
          <p className="text-zinc-400 mt-1 text-sm">Convert any public Spotify playlist to Apple Music</p>
        </div>

        <div className="w-full max-w-2xl bg-zinc-900/80 backdrop-blur-sm rounded-2xl border border-zinc-700/50 shadow-2xl overflow-hidden">

          {/* ── STEP: Input ── */}
          {(step === "input" || step === "error") && (
            <div className="p-8">
              <label className="block text-zinc-300 text-sm font-medium mb-2">
                Spotify Playlist URL
              </label>
              <div className="flex gap-3">
                <input
                  type="text"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder="https://open.spotify.com/playlist/..."
                  className="flex-1 bg-zinc-800 border border-zinc-600 rounded-xl px-4 py-3 text-white placeholder-zinc-500 focus:outline-none focus:border-green-500 focus:ring-1 focus:ring-green-500 text-sm"
                />
                <button
                  onClick={fetchPlaylist}
                  disabled={!url.trim()}
                  className="bg-green-500 hover:bg-green-400 disabled:opacity-40 disabled:cursor-not-allowed text-black font-semibold rounded-xl px-5 py-3 text-sm transition-colors whitespace-nowrap"
                >
                  Fetch Playlist
                </button>
              </div>

              {step === "error" && (
                <div className="mt-4 bg-red-900/30 border border-red-700/50 rounded-xl p-4 text-red-300 text-sm">
                  {error}
                </div>
              )}

              <p className="mt-4 text-zinc-500 text-xs">
                Only public Spotify playlists are supported. Apple Music requires a valid subscription.
              </p>
            </div>
          )}

          {/* ── STEP: Preview ── */}
          {step === "preview" && playlist && (
            <div>
              {/* Playlist header */}
              <div className="p-6 border-b border-zinc-700/50 flex gap-4 items-center">
                {playlist.image && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={playlist.image}
                    alt={playlist.name}
                    className="w-20 h-20 rounded-xl object-cover shadow-lg"
                  />
                )}
                <div className="flex-1 min-w-0">
                  <h2 className="text-white font-bold text-xl truncate">{playlist.name}</h2>
                  {playlist.owner && (
                    <p className="text-zinc-400 text-sm">by {playlist.owner}</p>
                  )}
                  {playlist.description && (
                    <p className="text-zinc-500 text-xs mt-1 line-clamp-2">{playlist.description}</p>
                  )}
                  <p className="text-zinc-400 text-sm mt-1">{playlist.tracks.length} tracks</p>
                </div>
              </div>

              {/* Track list */}
              <div className="max-h-72 overflow-y-auto divide-y divide-zinc-800">
                {playlist.tracks.map((track, i) => (
                  <div key={track.id} className="px-6 py-3 flex gap-3 items-center hover:bg-zinc-800/40">
                    <span className="text-zinc-600 text-xs w-5 text-right shrink-0">{i + 1}</span>
                    <div className="flex-1 min-w-0">
                      <p className="text-white text-sm font-medium truncate">{track.name}</p>
                      <p className="text-zinc-500 text-xs truncate">{track.artist} · {track.album}</p>
                    </div>
                    <span className="text-zinc-600 text-xs shrink-0">{formatDuration(track.duration_ms)}</span>
                  </div>
                ))}
              </div>

              {/* Actions */}
              <div className="p-6 border-t border-zinc-700/50 flex gap-3">
                <button
                  onClick={reset}
                  className="flex-1 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 font-medium rounded-xl px-4 py-3 text-sm transition-colors"
                >
                  ← Back
                </button>
                <button
                  onClick={startConversion}
                  disabled={!mkReady}
                  className="flex-1 bg-pink-600 hover:bg-pink-500 disabled:opacity-40 disabled:cursor-not-allowed text-white font-semibold rounded-xl px-4 py-3 text-sm transition-colors"
                >
                  {mkReady ? "Connect Apple Music & Convert" : "Loading MusicKit…"}
                </button>
              </div>
            </div>
          )}

          {/* ── STEP: Converting ── */}
          {step === "converting" && (
            <div className="p-8 text-center">
              <div className="mb-6">
                <div className="w-16 h-16 rounded-full bg-pink-600/20 flex items-center justify-center mx-auto mb-4">
                  <svg className="w-8 h-8 text-pink-400 animate-spin" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                  </svg>
                </div>
                <p className="text-white font-semibold mb-1">Converting…</p>
                <p className="text-zinc-400 text-sm line-clamp-1">{progress.label}</p>
              </div>

              {progress.total > 0 && (
                <>
                  <div className="w-full bg-zinc-800 rounded-full h-2 mb-2 overflow-hidden">
                    <div
                      className="bg-pink-500 h-2 rounded-full transition-all duration-300"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                  <p className="text-zinc-500 text-xs">
                    {progress.current} / {progress.total} tracks
                  </p>
                </>
              )}
            </div>
          )}

          {/* ── STEP: Done ── */}
          {step === "done" && result && playlist && (
            <div>
              {/* Summary */}
              <div className="p-6 border-b border-zinc-700/50 text-center">
                <div className="text-4xl mb-3">🎉</div>
                <h2 className="text-white font-bold text-xl mb-1">Playlist Created!</h2>
                <p className="text-zinc-400 text-sm mb-4">
                  <span className="text-green-400 font-semibold">{result.matched} matched</span>
                  {result.notFound > 0 && (
                    <>, <span className="text-red-400 font-semibold">{result.notFound} not found</span></>
                  )}
                  {" "}out of {playlist.tracks.length} tracks
                </p>
                <a
                  href={result.playlistUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-block bg-pink-600 hover:bg-pink-500 text-white font-semibold rounded-xl px-6 py-3 text-sm transition-colors"
                >
                  Open in Apple Music →
                </a>
              </div>

              {/* Track results */}
              <div className="max-h-72 overflow-y-auto divide-y divide-zinc-800">
                {result.tracks.map((t, i) => (
                  <div key={t.spotify.id} className="px-6 py-3 flex gap-3 items-center">
                    <span className="text-zinc-600 text-xs w-5 text-right shrink-0">{i + 1}</span>
                    <div className="flex-1 min-w-0">
                      <p className="text-white text-sm font-medium truncate">{t.spotify.name}</p>
                      <p className="text-zinc-500 text-xs truncate">{t.spotify.artist}</p>
                    </div>
                    {t.status === "matched" ? (
                      <span className="text-green-400 text-xs font-medium shrink-0">✓ Matched</span>
                    ) : (
                      <span className="text-red-400 text-xs font-medium shrink-0">✗ Not found</span>
                    )}
                  </div>
                ))}
              </div>

              {/* Start over */}
              <div className="p-6 border-t border-zinc-700/50">
                <button
                  onClick={reset}
                  className="w-full bg-zinc-800 hover:bg-zinc-700 text-zinc-300 font-medium rounded-xl px-4 py-3 text-sm transition-colors"
                >
                  Convert Another Playlist
                </button>
              </div>
            </div>
          )}
        </div>

        <p className="mt-6 text-zinc-600 text-xs text-center">
          Requires a Spotify app and an Apple Music subscription · Not affiliated with Spotify or Apple
        </p>
      </div>
    </>
  );
}
