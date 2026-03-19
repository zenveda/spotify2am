import { NextRequest, NextResponse } from "next/server";

interface SpotifyTrack {
  id: string;
  name: string;
  artists: { name: string }[];
  album: { name: string };
  duration_ms: number;
  external_urls: { spotify: string };
  preview_url: string | null;
}

interface TrackItem {
  track: SpotifyTrack | null;
}

async function getSpotifyToken(): Promise<string> {
  const clientId = process.env.SPOTIFY_CLIENT_ID;
  const clientSecret = process.env.SPOTIFY_CLIENT_SECRET;

  if (!clientId || !clientSecret) {
    throw new Error("Missing Spotify credentials");
  }

  const creds = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");
  const res = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: {
      Authorization: `Basic ${creds}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: "grant_type=client_credentials",
    next: { revalidate: 3000 },
  });

  if (!res.ok) throw new Error("Failed to get Spotify token");
  const data = await res.json();
  return data.access_token;
}

function extractPlaylistId(input: string): string | null {
  // Handle full URLs: https://open.spotify.com/playlist/PLAYLIST_ID
  const urlMatch = input.match(/playlist\/([a-zA-Z0-9]+)/);
  if (urlMatch) return urlMatch[1];
  // Handle plain IDs
  if (/^[a-zA-Z0-9]{22}$/.test(input.trim())) return input.trim();
  return null;
}

export async function GET(req: NextRequest) {
  const url = req.nextUrl.searchParams.get("url");
  if (!url) {
    return NextResponse.json({ error: "Missing url param" }, { status: 400 });
  }

  const playlistId = extractPlaylistId(url);
  if (!playlistId) {
    return NextResponse.json({ error: "Invalid Spotify playlist URL" }, { status: 400 });
  }

  try {
    const token = await getSpotifyToken();

    // Fetch playlist metadata
    const playlistRes = await fetch(
      `https://api.spotify.com/v1/playlists/${playlistId}?fields=id,name,description,images,owner(display_name),tracks(total)`,
      { headers: { Authorization: `Bearer ${token}` } }
    );

    if (!playlistRes.ok) {
      const err = await playlistRes.json().catch(() => ({}));
      return NextResponse.json(
        { error: err?.error?.message ?? "Playlist not found or private" },
        { status: playlistRes.status }
      );
    }

    const playlist = await playlistRes.json();

    // Fetch all tracks (paginate up to 500)
    const tracks: SpotifyTrack[] = [];
    let nextUrl: string | null =
      `https://api.spotify.com/v1/playlists/${playlistId}/tracks?limit=50&fields=next,items(track(id,name,artists(name),album(name),duration_ms,external_urls,preview_url))`;

    while (nextUrl && tracks.length < 500) {
      const currentUrl: string = nextUrl;
      const tracksRes = await fetch(currentUrl, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!tracksRes.ok) break;
      const tracksData = await tracksRes.json();
      const validTracks = (tracksData.items as TrackItem[])
        .map((item) => item.track)
        .filter((t): t is SpotifyTrack => t !== null);
      tracks.push(...validTracks);
      nextUrl = tracksData.next;
    }

    return NextResponse.json({
      id: playlist.id,
      name: playlist.name,
      description: playlist.description,
      owner: playlist.owner?.display_name,
      image: playlist.images?.[0]?.url ?? null,
      total: playlist.tracks?.total ?? tracks.length,
      tracks: tracks.map((t) => ({
        id: t.id,
        name: t.name,
        artist: t.artists.map((a) => a.name).join(", "),
        album: t.album.name,
        duration_ms: t.duration_ms,
        spotifyUrl: t.external_urls.spotify,
      })),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
