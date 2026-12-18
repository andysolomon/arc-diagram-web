# arc-diagram-web

Interactive Focus Canvas Mermaid diagram editor built with TypeScript, Effect TS (`effect@4.2.1`), Effect UI (`effect/ui`, `effect/ui/html`), and Mermaid v13.

## Features

- **Default `arc` dark Focus Canvas** with 5 WCAG-verified Arc themes (`arc`, `chalk`, `amber`, `cobalt`, `ink`) and `dark`, `light`, or `auto` polarity.
- **Minimizable floating Mermaid editor (`Cmd+\` / `Ctrl+\`)** that collapses to a compact top-left pill so the diagram canvas expands to full width.
- **Bidirectional Sequence editing**: edit Mermaid text on the left or manipulate actors, arrows (`->>`, `-->>`, `--)`, `<<->>`, `-x`), activations (`+`), focal highlights, notes, and fragments directly on the canvas.
- **14 examples across 12 Mermaid diagram types**: curated interactive Sequence diagrams plus live themed Mermaid fallback for Flowchart, State, ER, Class, Git Graph, Gantt, Timeline, User Journey, Mindmap, Pie, and Quadrant charts.
- **Responsive Desktop, iPad, and iPhone modes**: mobile uses a clean single-view `Diagram | Mermaid` switcher without split-screen clutter.
- **Exports**: Copy SVG, `.svg`, adaptive `.auto.svg` (`prefers-color-scheme`), editable `.drawio.svg`, 2x `.png`, standalone `.html`, and `.mmd`.

## Commands

```bash
npm install
npm run dev        # local Vite dev server on http://127.0.0.1:5173
npm run check      # typecheck + unit tests + Vite production build
npm run cf:dev     # preview built SPA on local Cloudflare Worker (Alchemy)
npm run cf:deploy  # deploy SPA Worker to Cloudflare via Alchemy
```
