# DSH Chart Generator — advanced rendering edition

A portable DeepSeek Harness `chart` tool that produces **one self-contained
interactive HTML file** per call. Everything is inlined — no CDN, no network —
so the output opens offline in any browser on any OS.

## Install

```
dsh plugin add @donghaiquan-man/dsh-chart
```

Or from source: `git clone https://github.com/donghaiquan-man/dsh-chart` and
install the directory via **Plugins → Add plugin**.

Screenshots:

![Dashboard](assets/screenshot-dashboard.png)
![Flow diagram](assets/screenshot-flow.png)
![3D chart](assets/screenshot-3d.png)

## Rendering technologies (all inlined, no network)

- **ECharts 5.6.0** (always) — core 2D charts.
- **ECharts-GL 2.0.9** (only for 3D kinds, +640 KB) — WebGL `bar3D`,
  `scatter3D`, `surface`, `globe`. Requires WebGL; forces the Canvas renderer.
- **d3-hierarchy 3.1.2** (only for `flow`/`mindmap`, +15 KB) — tidy-tree and
  radial layouts with a direction selector (top-down / left-right / radial).
- **Renderer toggle** — SVG ↔ Canvas. Large-data charts use `lttb` sampling,
  `large` and `progressive` rendering.
- **Native interactions** — dataZoom (inside + slider), brush, toolbox
  (magic type switch, restore, save image), roam on graphs/globes.
- **Viewport aware** — ResizeObserver, light/dark theme toggle,
  `prefers-reduced-motion` and `prefers-color-scheme` friendly, aria labels.
- **Editable & exportable** — in-page ECharts option editor with Apply;
  export PNG / SVG / JSON, and **Save HTML** re-inlines edited options into a
  fresh standalone file.

## Chart kinds (23)

Data: `bar`, `stacked`, `line`, `area`, `pie`, `doughnut`, `scatter`, `radar`,
`gauge`, `funnel`, `heatmap`, `candlestick`, `boxplot`.

Diagrams: `flow`, `mindmap`, `graph`, `sankey`, `treemap`, `sunburst`.

WebGL 3D: `bar3D`, `scatter3D`, `surface`, `globe`.

Anything else: pass a raw ECharts `option` object (escape hatch).

## Install

**Plugins → Add plugin** → select this directory. Plugin row: `chart-tools`.

## Use

```json
{
  "kind": "flow",
  "title": "Release pipeline",
  "nodes": [{"id":"a","label":"Commit"}, {"id":"b","label":"Build"}, {"id":"c","label":"Deploy"}],
  "edges": [{"from":"a","to":"b"}, {"from":"b","to":"c"}],
  "output": "pipeline.html"
}
```

3D example:

```json
{
  "kind": "bar3D",
  "title": "3D sales",
  "labels": ["Q1", "Q2", "Q3"],
  "series": [{"name": "A", "data": [3, 5, 2]}],
  "output": "sales3d.html"
}
```

Full control:

```json
{
  "option": { "title": {"text": "Custom"}, "series": [{"type": "line", "data": [1, 3, 2]}] },
  "output": "custom.html"
}
```

Relative output paths resolve against the session working directory; `.html`
is appended if missing.

## Portability & license

- Only Node built-ins + stable DSH core services (`tools`, `fs`,
  `workingDirectory`, `sandboxPolicy`); no npm runtime dependencies.
- `engines.dsh` is `^0.3.0-rc.1` (verified); adjust for other versions.
- Writes honor the session sandbox policy like the built-in file tools.
- Vendored libraries are unmodified: ECharts (Apache-2.0), ECharts-GL
  (Apache-2.0), d3-hierarchy (ISC). See `vendor/LICENSE.md`.

Typical file size: ~1.05 MB (2D), ~1.06 MB (tree), ~1.69 MB (3D).
