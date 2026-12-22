# SketchCheck AI

Upload a drawing and get a scored, specific critique — proportions, perspective, line quality, shading and composition, each marked on the work itself — or put two to six drawings side by side and see which one reads strongest.

**Live:** https://jctansg.github.io/sketchcheck-ai/

## Features
- Scored critique across five fundamentals with an overall ring gauge and per-criterion bars
- Annotations pinned directly on your drawing: each note points at the exact spot it refers to
- Optional brief (subject, medium, level) that sharpens the critique — empty by default and never stored
- Compare up to six drawings: ranked scores, a winner, a per-criterion table and concrete advice
- Photo stage with replace/remove, score overlay and pin toggle
- BYOK settings panel: any OpenAI-compatible `/chat/completions` vision endpoint
- Dark/light theme, installable PWA; twelve UI languages (Arabic is RTL)

## Languages
English, 中文, हिन्दी, Español, Français, Bahasa Indonesia, Português, Русский, العربية, 日本語, 한국어, Tiếng Việt — pick a language in the topbar.

## How it works
- Runs entirely in the browser; no backend of its own
- Bring your own key: point it at any OpenAI-compatible `/chat/completions` vision endpoint — the API key stays in localStorage (`sketchcheck-ai`) and requests go straight from your browser to your endpoint
- Drawings are resized on-device and sent to your configured endpoint only when you press Critique or Score and rank; nothing is stored on any server
- Scores are parsed from the model's JSON reply and rendered as gauges, bars and ranked tables

## Requirements
- Node.js `>=22.23.4`
- npm

## Commands
Run these from the project root:

```sh
npm install
npm run dev       # local dev server at localhost:4321/sketchcheck-ai/
npm run build     # production build into dist/
npm run preview   # preview dist/ locally
npm run astro ... # run Astro CLI commands
```

The deployable site is the `dist/` directory. It is deployed at `https://jctansg.github.io/sketchcheck-ai/`, so `astro.config.mjs` sets `site` and `base`.

## Languages
English lives at `/`; the other languages get their own routes (`/zh/`, `/hi/`, `/es/`, `/fr/`, `/id/`, `/pt/`, `/ru/`, `/ar/`, `/ja/`, `/ko/`, `/vi/`). Pick a language in the topbar to switch.

## Project structure
```text
src/
├── pageComponents/   Page body (Sketchcheck.astro)
├── layouts/          Base HTML document and head metadata
├── lib/              i18n dictionaries, locale helpers, SEO, sitemap
├── pages/            Routes (/ and /[locale]/), 404 and sitemap.xml endpoint
├── scripts/          Vanilla client entrypoint (app.js)
└── styles/           Global CSS
public/
├── icon.svg
├── og-image.png
├── manifest.webmanifest
└── sw.js             Service worker (PWA offline cache)
```

## Updating content
- Site identity and canonical URL: `SITE` in `src/content.js`
- Languages and URL prefixes: `src/lib/locales.js`
- Translations: `STR` in `src/lib/i18n.js`
- Page copy and markup: `src/pageComponents/Sketchcheck.astro`
- AI prompt and app logic: `src/scripts/app.js`

## Deployment
1. Run `npm run build`.
2. Upload the contents of `dist/` to the static host.
3. Confirm `SITE.url` in `src/content.js` and `base` in `astro.config.mjs` match the final public URL.

## License
MIT
