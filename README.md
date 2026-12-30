# MediaDuck

Modern, serverless local media library desktop app for Linux (Bazzite / GNOME / Wayland), built with **Electron, React, TypeScript, Vite, Tailwind CSS, and Framer Motion**.

## Highlights

- **OLED-First Dark Cinema UI:** Deep `#09090b` / `#0d0e12` aesthetic with warm duck-inspired amber gold accents (`#f59e0b` / `#fbbf24`), glassmorphism panels, and GPU-accelerated Framer Motion animations.
- **100% Local & Serverless:** Atomic JSON library database and offline image cache stored in Electron's `userData` directory.
- **Native MPV Playback + IPC:** Launches external `mpv` with `--input-ipc-server=/tmp/mediaduck-mpv.sock` to track live playback position (`time-pos` / `duration`), power the **Continue Watching** row, and auto-mark items watched past 90%.
- **Wayland HDR Ready:** Configurable MPV flags (`--fs`, `--profile=high-quality`, `--hwdec=auto-safe`) plus a one-click **Native Wayland HDR** toggle (`--vo=gpu-next --target-colorspace-hint --gpu-context=waylandvk`) and custom flags input.
- **Smart Local Scanner:** Multi-folder scanning for Movies and TV Shows (`.mkv`, `.mp4`, `.avi`, `.mov`, `.webm`), filename parsing (`S01E01`, `1x01`, Season subfolders), `ffprobe` quality badges (`4K UHD`, `HDR10 / DV`, `TrueHD Atmos`), and optional local `ffmpeg` episode thumbnails.
- **TMDB Metadata & Fix Match:** Automatic posters, 16:9 backdrops, synopses, ratings, cast, and season/episode details (`de-DE` / `en-US`) with manual **Fix Match** rematching and geometric SVG fallback artwork offline.

## Quick Start

```bash
npm install
npm run dev
```

## Notes for Bazzite / Linux Atomic

- **MPV:** If `mpv` is not installed in `PATH`, install it (e.g. via Flatpak `io.mpv.Mpv` or `brew`/`rpm-ostree`) and set the executable in **Settings → MPV Player** (e.g. `mpv` or `flatpak run io.mpv.Mpv`).
- **TMDB API Key:** Optional; get a free v3 API key or v4 Read Access Token from [themoviedb.org](https://www.themoviedb.org/settings/api) and paste it in **Settings** or during onboarding.
