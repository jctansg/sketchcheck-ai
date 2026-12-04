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

## Run locally
Any static server from the repo root or this folder:
```bash
python3 -m http.server 8000
# → http://localhost:8000/sketchcheck-ai/index.html
```
