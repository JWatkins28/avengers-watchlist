# Marvel Universe Watchlist

A local-first, comic-styled tracker for watching every MCU movie and TV series —
in release order or chronological order — with a live checklist. 100% static:
no server, no database, hostable straight from GitHub Pages.

## Run it locally

Just open `index.html` in a browser — or, for a nicer dev loop:

```bash
python -m http.server 8765
```

then visit **http://localhost:8765**.

## Host it on GitHub Pages

1. Push this folder to a GitHub repo.
2. Repo → **Settings → Pages** → Source: **Deploy from a branch** → `main` / `(root)`.
3. Your app is live at `https://<your-username>.github.io/<repo>/`.

No build step, no backend — it's just `index.html`, `style.css`, `app.js`, and
`movies-data.js`.

## How progress is saved (no database needed)

Three layers, from zero-effort to cross-device:

1. **`localStorage`** (always on) — checking a box saves instantly in that
   browser. Works offline, works the moment you open the page, no setup.
2. **Export / Import** (Settings ⚙️) — download your watched list as a small
   JSON file and import it on another device. Manual, but needs no account.
3. **GitHub Gist sync** (optional, Settings ⚙️) — paste a personal access
   token (classic, `gist` scope only) and the app stores your watched list in
   a private Gist on your own GitHub account. Every device you connect with
   that token reads/writes the same Gist, so your progress follows you
   anywhere — still no database, just GitHub's API acting as one. The app
   polls the Gist every ~15s, so an update from another device (or from
   Claude, if you ask it to edit the Gist for you) shows up automatically.

Movie data lives in `movies-data.js` — edit it there to adjust titles, notes,
or add new releases (e.g. when Avengers: Doomsday's status changes).
