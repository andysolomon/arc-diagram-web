# arc-diagram-web

Interactive Focus Canvas Mermaid diagram editor built with TypeScript, Effect TS (`effect@4.2.1`), Effect UI (`effect/ui`, `effect/ui/html`), `elkjs`, and Mermaid v13.

## Features

- **Default `arc` dark Focus Canvas** with 5 WCAG-verified Arc themes (`arc`, `chalk`, `amber`, `cobalt`, `ink`) and `dark`, `light`, or `auto` polarity.
- **4 curated Arc renderers** matching `andysolomon/arc-skills`'s `arc-diagram` engine pixel-for-pixel:
  - **Sequence diagrams**: full bidirectional canvas editing (drag actors, arrows, activations, focal highlights, notes, fragments, and resizable group boxes) with actor-attached editable draw.io export.
  - **Flowcharts**: ELK-based orthogonal layout with subgraphs, curated node shapes, label placement off borders and lines, wide row folding, focal accents, and editable draw.io export. Canvas editing: add, rename, reshape, group and delete nodes; connect, restyle, reverse, reconnect (drag an end) and delete edges; rename and ungroup subgraphs.
  - **State diagrams**: composite states, parallel regions, forks/joins/choices, notes, titled `%% @arc band` strips, folding, and editable draw.io export. Canvas editing: add, rename and delete states and notes; add, relabel, reverse, reconnect and delete transitions; rename composite states.
  - **Entity Relationship (ER) diagrams**: entity cards with PK/FK/UK rows, field-level port attachment, crow's feet, join-table styling, hub columns & folding, untangled trunks, and editable draw.io export. Canvas editing: add, rename and delete entities; add, edit and delete fields; relate entities; change cardinality and identifying, relabel, reconnect and delete relationships.
  - **Free positioning** in Flowcharts, State diagrams and ER diagrams: drag a node or entity to put it where you want. Its place is saved in the source as `%% @arc pos <id> <x> <y>`, the rest stays laid out automatically, and every export draws it there. **Re-layout** clears the pins; the pin button in the inspector clears one. Dropping a Flowchart node on a subgraph moves it into that group.
  - **Resizing groups** in Flowcharts and State diagrams: click a subgraph or composite state and drag a side or corner. Its contents stay put, whatever it reaches makes way, and it never gets smaller than its contents. The extra room is saved as `%% @arc pad <id> <top> <right> <bottom> <left>`; **Fit to contents** in the inspector, or **Re-layout**, clears it.
- **Automatic Mermaid fallback** for Class, Git Graph, Gantt, Timeline, User Journey, Mindmap, Pie, Quadrant, and any diagram opting out of curated layout, with warnings surfaced cleanly.
- **Minimizable floating Mermaid editor (`Cmd+\` / `Ctrl+\`)** with live line sync, click-to-select inspection, `%% @arc` semantic role/focal annotations, localStorage autosave, and shareable URL hashes.
- **Responsive Desktop, iPad, and iPhone modes**: mobile uses a clean single-view `Diagram | Mermaid` switcher without split-screen clutter.
- **Exports**: Copy SVG, `.svg`, adaptive `.auto.svg` (`prefers-color-scheme`), editable `.drawio.svg`, 2x `.png`, standalone `.html`, and `.mmd`.

## Commands

```bash
npm install
npm run dev        # local Vite dev server on http://127.0.0.1:5173
npm run check      # typecheck + unit tests + Vite production build
npm run test:e2e   # Playwright browser tests at phone and desktop sizes (builds and serves the app itself)
npm run cf:dev     # preview built SPA on local Cloudflare Worker (Alchemy)
npm run cf:deploy  # deploy SPA Worker to Cloudflare via Alchemy
```

The browser tests need Chromium once: `npx playwright install chromium`. To run them against a deployed site
instead of a local build, set `E2E_BASE_URL`, for example `E2E_BASE_URL=https://example.workers.dev npm run test:e2e`.
