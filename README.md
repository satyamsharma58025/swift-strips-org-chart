# Swift Strips India – Organization Chart

Interactive, editable organization chart with a liquid-glass UI and vector PDF export.
Plain static site: no build step, no dependencies to install.

The default chart is curated from the provided HR master data and includes its plant,
department, technical, and administrative employees. Frontline and facilities roles
such as drivers, helpers, housekeeping, cooking, and sweeping are omitted. The workbook
has no reporting lines; HR, Security, and Safety are shown as plant-support functions
under the Plant Head.

## Deploy

**Netlify:** push to GitHub → *Add new site → Import from Git* → pick the repo.
Build command: *(empty)* · Publish directory: `.`

**Render:** *New → Static Site* → pick the repo.
Build command: *(empty)* · Publish directory: `.` (or use `render.yaml` as a Blueprint).
Social previews use `assets/site-preview.webp` (1200 × 630). The default Render hostname is `https://swift-strips-org-chart.onrender.com/`; update the absolute `og:url`, `og:image`, and `twitter:image` URLs in `index.html` if you use a custom domain.

## Run locally
    python3 -m http.server 8080   # then open http://localhost:8080

## Use
- The chart opens on leadership; choose **Whole company** to fit everything, or select a department.
- Drag to pan, Ctrl/⌘ + scroll or pinch to zoom, **F** fits the screen, **/** focuses search.
- **Edit** → click a card to change name, phone, role, style, reporting line; add/delete/reorder; undo/redo.
- **Export** → single-page vector PDF (A0–A4; departments wrap into two rows, A0 is recommended, and below-minimum text triggers a warning) or multi-page A3 (leadership overview, shared small-department pages, and continuation pages as needed; names target at least 13pt and roles 10pt), plus CSV, JSON backup/import, and reset. JSON imports are limited to 1 MB and 500 entries, and are validated for chart structure and field sizes before applying.
- The site opens in light mode; the theme toggle switches modes until the page is reloaded.
- Edits are saved in the browser (localStorage). Use JSON backup/import to move edits between devices,
  or edit the `SEED` array in `index.html` to change the default chart for everyone.

Fonts (Inter, JetBrains Mono, Libre Baskerville) load from Google Fonts and fall back to system fonts offline. jsPDF 2.5.1 is bundled in `vendor/` (MIT). Logo: `assets/logo.png`.
