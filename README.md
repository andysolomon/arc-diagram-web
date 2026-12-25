# arc-diagram-web

Interactive Focus Canvas Mermaid diagram editor built with TypeScript, Effect TS (`effect@4.2.1`), Effect UI (`effect/ui`, `effect/ui/html`), `elkjs`, and Mermaid v13.

## One canvas, four views

Keys `1` to `4` switch between them.

- **Edit** is the canvas and the Mermaid editor.
- **Walk** goes through the diagram one step at a time. Steps come from the drawing, or from `%% @arc step A->B: Title | detail`.
- **Compare** marks what is new, changed and gone since the diagram was opened, in one drawing.
- **Text** is the diagram in characters, for commits, comments and terminals.

Drop a `.mmd`, `.md`, or anything this app exported on the window to open it.

## Links and reviews

- **Share** makes a link, `/d/<id>`: a page that walks through the diagram, with a picture at `/d/<id>.svg` (or `.png`, `.txt`, `.mmd`) for a README. Whoever made it can update or delete it, from the same browser.
- **Reviews**, `/r/<id>`, are for diagrams an agent drew. The reviewer keeps or drops each change and comments on parts of the drawing. The agent gets the diagram with only the kept changes, and the comments. `arc-diagram review` in arc-skills asks for one, and `%% @arc change "Title": NodeA, A->B | why` groups and explains changes. A review is deleted after 7 days.

Anyone with an address can open it, and nobody can list them. The Worker (`src/server`) keeps both in D1. The rate limit and the database are set up in `cloudflare/alchemy.run.ts`.

## Features

- **Default `arc` dark Focus Canvas** with 5 WCAG-verified Arc themes (`arc`, `chalk`, `amber`, `cobalt`, `ink`) and `dark`, `light`, or `auto` polarity.
- **5 curated Arc renderers** matching `andysolomon/arc-skills`'s `arc-diagram` engine pixel-for-pixel:
  - **Sequence diagrams**: full bidirectional canvas editing (drag actors, arrows, activations, focal highlights, notes, fragments, and resizable group boxes) with actor-attached editable draw.io export.
  - **Flowcharts**: ELK-based orthogonal layout with subgraphs, curated node shapes, label placement off borders and lines, wide row folding, focal accents, and editable draw.io export. Canvas editing: add, rename, reshape, group and delete nodes; connect, restyle, reverse, reconnect (drag an end) and delete edges; rename and ungroup subgraphs.
  - **State diagrams**: composite states, parallel regions, forks/joins/choices, notes, titled `%% @arc band` strips, folding, and editable draw.io export. Canvas editing: add, rename and delete states and notes; add, relabel, reverse, reconnect and delete transitions; rename composite states.
  - **Entity Relationship (ER) diagrams**: entity cards with PK/FK/UK rows, field-level port attachment, crow's feet, join-table styling, hub columns & folding, untangled trunks, and editable draw.io export. Canvas editing: add, rename and delete entities; add, edit and delete fields; relate entities; change cardinality and identifying, relabel, reconnect and delete relationships.
  - **Class diagrams**: drawn in the Arc style. There is no canvas editing for them yet, so change the Mermaid.
  - **Free positioning** in Flowcharts, State diagrams and ER diagrams: drag a node or entity to put it where you want. Its place is saved in the source as `%% @arc pos <id> <x> <y>`, the rest stays laid out automatically, and every export draws it there. **Re-layout** clears the pins; the pin button in the inspector clears one. Dropping a Flowchart node on a subgraph moves it into that group.
  - **Resizing groups** in Flowcharts and State diagrams: click a subgraph or composite state and drag a side or corner. Its contents stay put, whatever it reaches makes way, and it never gets smaller than its contents. The extra room is saved as `%% @arc pad <id> <top> <right> <bottom> <left>`; **Fit to contents** in the inspector, or **Re-layout**, clears it.
- **Automatic Mermaid fallback** for Git Graph, Gantt, Timeline, User Journey, Mindmap, Pie, Quadrant, and any diagram opting out of curated layout, with warnings surfaced cleanly.
- **Minimizable floating Mermaid editor (`Cmd+\` / `Ctrl+\`)** with live line sync, click-to-select inspection, `%% @arc` semantic role/focal annotations, localStorage autosave, and shareable URL hashes.
- **Responsive Desktop, iPad, and iPhone modes**: mobile uses a clean single-view `Diagram | Mermaid` switcher without split-screen clutter.
- **Exports**: Copy SVG, `.svg`, adaptive `.auto.svg` (`prefers-color-scheme`), editable `.drawio.svg`, 2x `.png`, standalone `.html`, and `.mmd`.

## Commands

```bash
npm install
npm run dev        # local Vite dev server on http://127.0.0.1:5173
npm run check      # typecheck + unit tests + Vite production build
npm run test:e2e   # Playwright browser tests at phone and desktop sizes (builds and serves the app itself)
npm run serve      # build, then run the real Worker code with SQLite on http://127.0.0.1:4317
npm run cf:dev     # preview built SPA on local Cloudflare Worker (Alchemy)
npm run cf:deploy  # deploy SPA Worker to Cloudflare via Alchemy
```

The browser tests need Chromium once: `npx playwright install chromium`. To run them against a deployed site
instead of a local build, set `E2E_BASE_URL`, for example `E2E_BASE_URL=https://example.workers.dev npm run test:e2e`.

To send reviews and links from `arc-diagram` to a local server, set `ARC_DIAGRAM_SERVER=http://127.0.0.1:4317`.

## The shared engine

Most of `src/engine` is copied from the `arc-diagram` skill, and `src/engine/engine-manifest.json` lists those files. Change them in arc-skills, then run
`npm run engine:sync -- <path to arc-skills>`. A test fails when a copied file was edited here.

Pinned positions and group sizes (`positions.ts`, `pinned-layout.ts`, `group-resize.ts`) are only here so far. The skill lays those diagrams out automatically.
