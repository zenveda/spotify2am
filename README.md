# Spotify → Apple Music Converter

A Next.js web app that converts public Spotify playlists into Apple Music playlists. Deployable to Vercel in minutes.

## How it works

1. Paste a public Spotify playlist URL
2. The app fetches all tracks via the Spotify Web API (no login needed for public playlists)
3. You authorize with Apple Music via MusicKit JS
4. Each track is searched in the Apple Music catalog
5. A new Apple Music playlist is created with all matched songs

## Prerequisites

### Spotify
- A free [Spotify Developer](https://developer.spotify.com/dashboard) account
- Create an app → get **Client ID** and **Client Secret**

### Apple Music
- An Apple Developer Program membership ($99/year)
- Enable the **MusicKit** capability and generate a private key (.p8)
- Your **Team ID** (found in Apple Developer portal)
- The **Key ID** of the generated key

## Setup

1. Clone the repo and install dependencies:
   ```bash
   npm install
   ```

2. Copy `.env.example` to `.env.local` and fill in your credentials:
   ```bash
   cp .env.example .env.local
   ```

   For the `APPLE_PRIVATE_KEY`, base64-encode your `.p8` file:
   ```bash
   base64 -i AuthKey_XXXXXXXX.p8 | tr -d '\n'
   ```

3. Run locally:
   ```bash
   npm run dev
   ```

## Deploy to Vercel

1. Push this repo to GitHub
2. Import the project in [Vercel](https://vercel.com)
3. Add the environment variables from `.env.example` in the Vercel dashboard
4. Deploy!

## Environment Variables

| Variable | Description |
|---|---|
| `SPOTIFY_CLIENT_ID` | Spotify app client ID |
| `SPOTIFY_CLIENT_SECRET` | Spotify app client secret |
| `APPLE_TEAM_ID` | Apple Developer Team ID |
| `APPLE_KEY_ID` | MusicKit key ID |
| `APPLE_PRIVATE_KEY` | Base64-encoded `.p8` private key (or raw PEM) |

## Limitations

- Only **public** Spotify playlists are supported (no user OAuth for Spotify)
- Up to **500 tracks** per playlist are fetched
- Track matching is fuzzy (name + artist search) — some tracks may not be found if they have different names across platforms
- Creating a playlist requires an **Apple Music subscription**
