/**
 * DSH chart plugin — model-facing `chart` tool, advanced rendering edition.
 *
 * Generates one self-contained interactive HTML file per call. ECharts is
 * always inlined; ECharts-GL is inlined only for 3D kinds and d3-hierarchy only
 * for tree layouts, so ordinary charts stay small. No CDN or network: output
 * opens offline in any browser, on any OS, across DSH versions.
 *
 * Renderer features in every file: SVG/Canvas toggle, dataZoom, brush,
 * toolbox, large-data sampling, ResizeObserver, theme toggle, reduced-motion
 * support, aria labels, and "Save as HTML" that re-inlines edited options.
 *
 * @module @local/dsh-chart
 */

import { readFile } from 'node:fs/promises'

const LIB_CACHE = {}
async function loadLib(name) {
  if (LIB_CACHE[name]) return LIB_CACHE[name]
  try {
    LIB_CACHE[name] = await readFile(new URL(`./vendor/${name}`, import.meta.url), 'utf8')
    return LIB_CACHE[name]
  } catch (error) {
    throw new Error(`chart: cannot read vendored ${name} (${error.message})`)
  }
}

const KIND_LABELS = {
  bar: 'Bar chart', stacked: 'Stacked bar chart', line: 'Line chart', area: 'Area chart',
  pie: 'Pie chart', doughnut: 'Doughnut chart', scatter: 'Scatter plot',
  radar: 'Radar chart', gauge: 'Gauge chart', funnel: 'Funnel chart',
  heatmap: 'Heatmap', candlestick: 'Candlestick chart', boxplot: 'Box plot',
  flow: 'Flow diagram', mindmap: 'Mind map', graph: 'Network graph',
  sankey: 'Sankey diagram', treemap: 'Treemap', sunburst: 'Sunburst chart',
  bar3D: '3D bar chart (WebGL)', scatter3D: '3D scatter plot (WebGL)',
  surface: '3D surface (WebGL)', globe: '3D globe (WebGL)',
}
const GL_KINDS = new Set(['bar3D', 'scatter3D', 'surface', 'globe'])
const TREE_KINDS = new Set(['flow', 'mindmap'])

const PALETTE = [
  '#4f8cff', '#ff7a59', '#34c759', '#ffc542', '#9b6cff', '#ff5c8a',
  '#00b8d9', '#7ed321', '#f5a623', '#8b9bb4', '#e85d75', '#52c4a8',
]

function isRecord(v) { return typeof v === 'object' && v !== null && !Array.isArray(v) }
function esc(v) {
  return String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}
function num(v, f = 0) { const n = Number(v); return Number.isFinite(n) ? n : f }
function inlineJson(v) { return JSON.stringify(v, null, 2).replace(/</g, '\\u003c') }
function coerce(v, f) {
  if (v === undefined || v === null) return f
  if (typeof v !== 'string') return v
  const t = v.trim()
  if (t === '') return f
  try { return JSON.parse(t) } catch { return v }
}

/** Turn a node/edge list into a d3.stratify-compatible tree (single-root heuristic). */
function buildTreeData(nodes, edges) {
  if (nodes.length === 0) return []
  const incoming = new Map(nodes.map(n => [n.id, 0]))
  edges.forEach(e => { if (incoming.has(e.to)) incoming.set(e.to, incoming.get(e.to) + 1) })
  const roots = nodes.filter(n => incoming.get(n.id) === 0)
  const root = (roots[0] || nodes[0]).id
  const parent = new Map([[root, null]])
  const children = new Map([[root, []]])
  const byId = new Map(nodes.map(n => [n.id, n]))
  // BFS assigns the first reachable parent; cycles are broken by first discovery.
  const queue = [root]
  while (queue.length) {
    const id = queue.shift()
    edges.filter(e => e.from === id).forEach(e => {
      if (!byId.has(e.to) || parent.has(e.to)) return
      parent.set(e.to, id)
      if (!children.has(id)) children.set(id, [])
      children.get(id).push(e.to)
      if (!children.has(e.to)) children.set(e.to, [])
      queue.push(e.to)
    })
  }
  // Attach orphans (cycles / disconnected) to the root so every node is placed.
  nodes.forEach(n => {
    if (!parent.has(n.id) && n.id !== root) {
      parent.set(n.id, root)
      if (!children.has(root)) children.set(root, [])
      children.get(root).push(n.id)
      if (!children.has(n.id)) children.set(n.id, [])
    }
  })
  return nodes.map(n => ({
    id: n.id, label: n.label, value: n.value,
    parentId: parent.get(n.id) === null ? null : parent.get(n.id),
  }))
}

/** Normalize convenience params into a canonical spec + a concrete ECharts option. */
/** Resolve a case-insensitive kind to its canonical camelCase key. */
function resolveKind(input) {
  const wanted = String(input || 'bar').toLowerCase()
  return Object.keys(KIND_LABELS).find(k => k.toLowerCase() === wanted)
}

function normalizeSpec(raw) {
  if (!isRecord(raw)) throw new Error('chart: spec must be an object')
  const kind = resolveKind(raw.kind)
  if (kind === undefined) {
    throw new Error(`chart: unknown kind "${raw.kind}"; expected one of ${Object.keys(KIND_LABELS).join(', ')} or use "option"`)
  }
  const dark = raw.theme === 'dark'
  const spec = {
    kind,
    title: typeof raw.title === 'string' && raw.title.trim() !== '' ? raw.title.trim() : KIND_LABELS[kind],
    width: Math.min(2400, Math.max(320, Math.round(num(raw.width, 900)))),
    height: Math.min(1800, Math.max(280, Math.round(num(raw.height, 560)))),
    theme: dark ? 'dark' : 'light',
    legend: raw.legend !== false,
    needsGL: GL_KINDS.has(kind),
    needsD3: TREE_KINDS.has(kind),
  }
  const colors = Array.isArray(raw.colors) && raw.colors.length > 0
    ? raw.colors.map((c, i) => String(c || PALETTE[i % PALETTE.length]))
    : PALETTE.slice()

  const rawOption = coerce(raw.option, undefined)
  if (isRecord(rawOption)) {
    spec.option = { backgroundColor: dark ? '#121826' : (rawOption.backgroundColor ?? 'transparent'), ...rawOption }
    return spec
  }

  const labelsRaw = coerce(raw.labels, [])
  const seriesRaw = coerce(raw.series, [])
  const nodesRaw = coerce(raw.nodes, [])
  const edgesRaw = coerce(raw.edges, [])
  if (!Array.isArray(labelsRaw)) throw new Error('chart: labels must be an array')
  if (!Array.isArray(seriesRaw)) throw new Error('chart: series must be an array')
  if (!Array.isArray(nodesRaw)) throw new Error('chart: nodes must be an array')
  if (!Array.isArray(edgesRaw)) throw new Error('chart: edges must be an array')
  const labels = labelsRaw.map(String)
  const series = seriesRaw.map((s, si) => {
    if (!isRecord(s)) throw new Error(`chart: series[${si}] must be an object`)
    const name = typeof s.name === 'string' && s.name !== '' ? s.name : `Series ${si + 1}`
    if (Array.isArray(s.data)) return { name, data: s.data }
    const pts = coerce(s.points, [])
    if (!Array.isArray(pts)) throw new Error(`chart: series[${si}].points must be an array`)
    return { name, data: pts.map((p, pi) => Array.isArray(p) ? p : isRecord(p)
      ? [num(p.x !== undefined ? p.x : p.label, pi), num(p.y !== undefined ? p.y : p.value, 0)]
      : [pi, num(p, 0)]) }
  })

  const ink = dark ? '#e6edf7' : '#1f2b3d'
  const muted = dark ? '#9aa8bd' : '#64748b'
  const line = dark ? '#33405a' : '#e3e9f2'
  const axes = {
    axisLine: { lineStyle: { color: muted } }, axisLabel: { color: muted },
    splitLine: { lineStyle: { color: line } }, nameTextStyle: { color: muted },
  }
  const base = {
    backgroundColor: dark ? '#121826' : 'transparent',
    color: colors,
    title: { text: spec.title, left: 'center', top: 10, textStyle: { color: ink, fontSize: 16 } },
    tooltip: { trigger: 'axis' },
    legend: spec.legend ? { bottom: 4, textStyle: { color: muted } } : undefined,
    textStyle: { color: ink },
    animationDuration: 500,
    toolbox: {
      right: 12, top: 8,
      feature: {
        dataZoom: { title: { zoom: 'Zoom', back: 'Reset zoom' } },
        magicType: { type: ['line', 'bar', 'stack'], title: { line: 'Line', bar: 'Bar', stack: 'Stack' } },
        restore: { title: 'Restore' },
        saveAsImage: { title: 'Save image', pixelRatio: 2 },
      },
      iconStyle: { borderColor: muted },
    },
  }
  if (!base.legend) delete base.legend
  const cartesian = () => ({
    grid: { left: 12, right: 24, bottom: 44, top: spec.legend ? 78 : 58, containLabel: true },
    xAxis: { type: 'category', data: labels, name: typeof raw.xLabel === 'string' ? raw.xLabel : '', ...axes },
    yAxis: { type: 'value', name: typeof raw.yLabel === 'string' ? raw.yLabel : '', ...axes },
    dataZoom: [{ type: 'inside', throttle: 50 }, { type: 'slider', height: 16, bottom: 28, borderColor: line, fillerColor: 'rgba(79,140,255,.18)', handleStyle: { color: colors[0] }, textStyle: { color: muted } }],
    brush: { toolbox: ['rect', 'polygon', 'keep', 'clear'], xAxisIndex: 0, brushStyle: { borderWidth: 1, color: 'rgba(79,140,255,.2)' } },
  })

  let option
  switch (kind) {
    case 'bar':
    case 'stacked':
      option = { ...base, ...cartesian(), series: series.map(s => ({ name: s.name, type: 'bar', data: s.data, ...(kind === 'stacked' ? { stack: 'total' } : {}), emphasis: { focus: 'series' } })) }
      break
    case 'line':
    case 'area':
      option = {
        ...base, ...cartesian(),
        series: series.map(s => ({
          name: s.name, type: 'line', data: s.data, smooth: true, symbol: 'circle', symbolSize: 6,
          sampling: 'lttb', large: s.data.length > 5000, largeThreshold: 2000, progressive: 4000,
          ...(kind === 'area' ? { areaStyle: {} } : {}), emphasis: { focus: 'series' },
        })),
      }
      break
    case 'scatter':
      option = {
        ...base,
        grid: cartesian().grid,
        xAxis: { type: 'value', name: typeof raw.xLabel === 'string' ? raw.xLabel : '', ...axes },
        yAxis: { type: 'value', name: typeof raw.yLabel === 'string' ? raw.yLabel : '', ...axes },
        dataZoom: cartesian().dataZoom, brush: cartesian().brush,
        tooltip: { trigger: 'item' },
        series: series.map(s => ({
          name: s.name, type: 'scatter', data: s.data, symbolSize: 10,
          large: s.data.length > 5000, largeThreshold: 2000, progressive: 5000,
          emphasis: { focus: 'series' },
        })),
      }
      break
    case 'pie':
    case 'doughnut':
      if (series.length === 0) throw new Error('chart: at least one series is required')
      option = {
        ...base,
        tooltip: { trigger: 'item', formatter: '{b}: {c} ({d}%)' },
        legend: spec.legend ? { orient: 'vertical', left: 8, top: 'middle', textStyle: { color: muted } } : undefined,
        series: [{
          name: series[0].name, type: 'pie',
          radius: kind === 'doughnut' ? ['40%', '68%'] : '62%',
          center: spec.legend ? ['58%', '55%'] : ['50%', '55%'],
          data: labels.map((label, i) => ({ name: label, value: num(series[0].data[i], 0) })),
          label: { color: ink },
        }],
      }
      if (!option.legend) delete option.legend
      break
    case 'radar': {
      const max = Math.max(1, ...series.flatMap(s => s.data.map(v => num(v, 0)))) * 1.1
      option = {
        ...base,
        tooltip: { trigger: 'item' },
        radar: {
          indicator: labels.map(label => ({ name: label, max })),
          center: ['50%', '60%'], radius: '60%', axisName: { color: muted },
          splitLine: { lineStyle: { color: line } },
          splitArea: { areaStyle: { color: [dark ? '#1e2637' : '#fff', dark ? '#171f2e' : '#f6f8fb'] } },
        },
        series: [{ type: 'radar', data: series.map(s => ({ name: s.name, value: s.data.map(v => num(v, 0)) })) }],
      }
      break
    }
    case 'gauge': {
      const value = num(raw.value !== undefined ? raw.value : (series[0]?.data?.[0] ?? 0), 0)
      const max = num(raw.max, 100)
      option = {
        ...base,
        series: [{
          type: 'gauge', min: 0, max, data: [{ value, name: series[0]?.name || '' }],
          axisLine: { lineStyle: { width: 12 } },
          detail: { formatter: `{value}${raw.unit || ''}`, color: ink, offsetCenter: [0, '60%'] },
          title: { color: muted, offsetCenter: [0, '85%'] },
        }],
      }
      break
    }
    case 'funnel':
      if (series.length === 0) throw new Error('chart: at least one series is required')
      option = {
        ...base,
        tooltip: { trigger: 'item', formatter: '{b}: {c}' },
        series: [{ type: 'funnel', left: '12%', width: '76%', data: labels.map((label, i) => ({ name: label, value: num(series[0].data[i], 0) })), label: { color: ink } }],
      }
      break
    case 'heatmap': {
      const matrix = coerce(raw.matrix, [])
      if (!Array.isArray(matrix)) throw new Error('chart: matrix must be a 2D array')
      const yl = coerce(raw.yLabels, undefined)
      const yLabels = Array.isArray(yl) ? yl : series.map(s => s.name)
      const grid = []
      let min = Infinity, max = -Infinity
      matrix.forEach((row, yi) => {
        if (!Array.isArray(row)) return
        row.forEach((v, xi) => { const n = num(v, 0); grid.push([xi, yi, n]); min = Math.min(min, n); max = Math.max(max, n) })
      })
      if (!isFinite(min)) { min = 0; max = 1 }
      option = {
        ...base, grid: cartesian().grid,
        xAxis: { type: 'category', data: labels, ...axes },
        yAxis: { type: 'category', data: yLabels.map(String), ...axes },
        tooltip: { position: 'top' },
        visualMap: { min, max, calculable: true, orient: 'vertical', right: 8, top: 'middle', textStyle: { color: muted } },
        series: [{ type: 'heatmap', data: grid, label: { show: false }, emphasis: { itemStyle: { shadowBlur: 10 } } }],
      }
      break
    }
    case 'candlestick':
    case 'boxplot':
      if (series.length === 0) throw new Error('chart: at least one series is required')
      option = {
        ...base, ...cartesian(),
        yAxis: { ...cartesian().yAxis, scale: true },
        series: [{ name: series[0].name, type: kind, data: series[0].data }],
      }
      break
    case 'sankey': {
      const nodes = nodesRaw.map(n => isRecord(n) ? n : { id: String(n) })
      if (nodes.length === 0) throw new Error('chart: at least one node is required')
      const idToLabel = new Map(nodes.map((n, i) => [String(n.id ?? `n${i + 1}`), String(n.label ?? n.id ?? `n${i + 1}`)]))
      option = {
        ...base, tooltip: { trigger: 'item', formatter: '{b}' },
        series: [{
          type: 'sankey', left: 12, right: 100, top: 70, bottom: 20,
          data: nodes.map((n, i) => ({ name: idToLabel.get(String(n.id ?? `n${i + 1}`)) })),
          links: edgesRaw.filter(isRecord).map(e => ({
            source: idToLabel.get(String(e.from ?? e.source)) || String(e.from ?? e.source),
            target: idToLabel.get(String(e.to ?? e.target)) || String(e.to ?? e.target),
            value: num(e.value, 1),
          })),
          label: { color: ink }, lineStyle: { color: 'gradient', opacity: 0.45 },
        }],
      }
      break
    }
    case 'flow':
    case 'mindmap': {
      const nodes = nodesRaw.map((n, i) => {
        if (!isRecord(n)) throw new Error(`chart: nodes[${i}] must be an object`)
        const id = String(n.id ?? `n${i + 1}`)
        return { id, label: String(n.label ?? id), value: n.value, group: n.group !== undefined ? String(n.group) : undefined }
      })
      if (nodes.length === 0) throw new Error('chart: at least one node is required')
      const edges = edgesRaw.filter(isRecord).map(e => ({
        from: String(e.from ?? e.source), to: String(e.to ?? e.target), label: e.label !== undefined ? String(e.label) : undefined,
      }))
      const idToLabel = new Map(nodes.map(n => [n.id, n.label]))
      const groups = {}
      nodes.forEach(n => { const g = n.group || 'default'; (groups[g] = groups[g] || []).push(n) })
      const gKeys = Object.keys(groups)
      // The client computes x/y via d3-hierarchy; provide a placeholder graph.
      spec.treeData = buildTreeData(nodes, edges)
      spec.treeEdges = edges.map(e => ({
        source: idToLabel.get(e.from) || e.from,
        target: idToLabel.get(e.to) || e.to,
        ...(e.label !== undefined ? { label: e.label } : {}),
      }))
      spec.treeDirection = raw.direction === 'lr' ? 'lr' : 'tb'
      option = {
        ...base, tooltip: { trigger: 'item' },
        legend: spec.legend && gKeys.length > 1 ? { bottom: 4, data: gKeys, textStyle: { color: muted } } : undefined,
        series: [{
          type: 'graph', layout: 'none', roam: true, left: 20, right: 20, top: 60, bottom: 40,
          data: nodes.map((n, i) => ({
            name: n.label, x: 0, y: 0, symbolSize: num(n.value, 42),
            category: gKeys.indexOf(n.group || 'default'),
            label: { show: true, position: 'right', color: ink },
            itemStyle: { color: colors[i % colors.length] },
          })),
          links: spec.treeEdges.map(e => ({
            source: e.source, target: e.target,
            ...(e.label !== undefined ? { label: { show: true, formatter: e.label, color: muted } } : {}),
            lineStyle: { color: muted, curveness: 0.12 },
          })),
          categories: gKeys.map(g => ({ name: g })),
          emphasis: { focus: 'adjacency' },
        }],
      }
      if (!option.legend) delete option.legend
      break
    }
    case 'graph': {
      const nodes = nodesRaw.map((n, i) => {
        if (!isRecord(n)) throw new Error(`chart: nodes[${i}] must be an object`)
        const id = String(n.id ?? `n${i + 1}`)
        return { id, label: String(n.label ?? id), group: n.group, value: n.value }
      })
      if (nodes.length === 0) throw new Error('chart: at least one node is required')
      const idToLabel = new Map(nodes.map(n => [n.id, n.label]))
      const catIndex = new Map(nodes.map((n, i) => [n.group || 'default', i]))
      option = {
        ...base, tooltip: { trigger: 'item' },
        series: [{
          type: 'graph', layout: 'force', roam: true, top: 60, bottom: 20,
          data: nodes.map((n, i) => ({
            name: n.label, symbolSize: num(n.value, 42),
            category: catIndex.get(n.group || 'default') ?? 0,
            label: { show: true, position: 'right', color: ink },
            itemStyle: { color: colors[i % colors.length] },
          })),
          links: edgesRaw.filter(isRecord).map(e => ({
            source: idToLabel.get(String(e.from ?? e.source)) || String(e.from ?? e.source),
            target: idToLabel.get(String(e.to ?? e.target)) || String(e.to ?? e.target),
            lineStyle: { color: muted, curveness: 0.12 },
          })),
          force: { repulsion: 220, edgeLength: [80, 180] },
          emphasis: { focus: 'adjacency' },
        }],
      }
      break
    }
    case 'treemap':
    case 'sunburst': {
      const nodes = nodesRaw.map((n, i) => isRecord(n) ? n : { id: String(n), label: String(n) })
      const hasGroups = nodes.some(n => n.group !== undefined)
      let data
      if (hasGroups) {
        const groups = {}
        nodes.forEach((n, i) => {
          const g = String(n.group ?? 'default')
          ;(groups[g] = groups[g] || []).push({ name: String(n.label ?? n.id ?? `n${i + 1}`), value: num(n.value, 1) })
        })
        data = Object.entries(groups).map(([g, children]) => ({ name: g, children }))
      } else {
        data = nodes.map((n, i) => ({ name: String(n.label ?? n.id ?? `n${i + 1}`), value: num(n.value, 1) }))
      }
      option = {
        ...base, tooltip: { trigger: 'item' },
        series: [{
          type: kind, data,
          ...(kind === 'sunburst'
            ? { radius: ['12%', '85%'], center: ['50%', '55%'], label: { color: ink } }
            : { roam: false, top: 70, bottom: 16, label: { color: '#fff' } }),
        }],
      }
      break
    }
    case 'bar3D':
    case 'scatter3D':
    case 'surface':
    case 'globe': {
      // WebGL charts: ECharts-GL is inlined for these kinds only.
      const grid3D = {
        boxWidth: 120, boxDepth: 80, boxHeight: 80,
        viewControl: { autoRotate: false, projection: 'perspective' },
        light: { main: { shadow: true, alpha: 35, beta: 30 }, ambient: { intensity: 0.4 } },
        axisLine: { lineStyle: { color: muted } },
        axisLabel: { color: muted },
        splitLine: { lineStyle: { color: line } },
        environment: 'auto',
      }
      if (kind === 'globe') {
        option = {
          ...base,
          tooltip: {},
          globe: {
            baseTexture: null, shading: 'color', globeRadius: 100,
            environment: null,
            light: { ambient: { intensity: 0.6 }, main: { intensity: 1.2, shadow: false } },
            viewControl: { autoRotate: false, distance: 220, alpha: 20, beta: 150 },
          },
          series: series.length ? [{
            type: 'scatter3D', coordinateSystem: 'globe',
            data: series[0].data.map((d, i) => ({
              name: labels[i] || String(i),
              value: Array.isArray(d) ? d : [num(d), num(d), num(d)],
              itemStyle: { color: colors[i % colors.length] },
            })),
            symbolSize: 8,
          }] : [],
        }
      } else if (kind === 'surface') {
        const data = series.length ? series[0].data.map(d => Array.isArray(d) ? d : [num(d), num(d), num(d)]) : []
        option = {
          ...base, tooltip: {},
          grid3D,
          xAxis3D: { type: 'value', name: raw.xLabel || 'x', ...axes },
          yAxis3D: { type: 'value', name: raw.yLabel || 'y', ...axes },
          zAxis3D: { type: 'value', name: 'z', ...axes },
          series: [{ type: 'surface', wireframe: { show: true }, data, shading: 'lambert' }],
        }
      } else {
        const xLabels = labels.length ? labels : series[0]?.data?.map((_, i) => String(i)) || []
        const data = []
        series.forEach((s, si) => s.data.forEach((d, i) => {
          const xyz = Array.isArray(d) ? d : [num(d), si, num(d)]
          data.push({ value: [xyz[0] !== undefined ? xyz[0] : i, xyz[1] !== undefined ? xyz[1] : si, xyz[2] !== undefined ? xyz[2] : num(d)], name: s.name })
        }))
        option = {
          ...base, tooltip: {}, grid3D,
          xAxis3D: { type: 'category', data: xLabels, ...axes },
          yAxis3D: { type: 'category', data: series.map(s => s.name), ...axes },
          zAxis3D: { type: 'value', ...axes },
          series: [{
            type: kind === 'bar3D' ? 'bar3D' : 'scatter3D',
            data,
            ...(kind === 'bar3D' ? { shading: 'lambert', boxWidth: 12, boxDepth: 12, barSize: 8 } : { symbolSize: 10 }),
          }],
        }
      }
      break
    }
    default:
      throw new Error(`chart: unsupported kind "${kind}"`)
  }
  spec.option = option
  return spec
}

/** Resolve output path against the session working directory when relative. */
async function resolveOutputPath(ctx, exec, rawPath) {
  if (typeof rawPath !== 'string' || rawPath.trim() === '') throw new Error('chart: output is required (an .html file path)')
  let output = rawPath.trim()
  if (!/\.html?$/i.test(output)) output += '.html'
  const path = await import('node:path')
  let cwd
  try { cwd = await ctx.workingDirectory.ensure(exec.agent, exec.signal) } catch { cwd = undefined }
  return path.resolve(cwd || process.cwd(), output)
}

/** Build the complete standalone HTML. */
function buildHtml(spec) {
  const ec = LIB_CACHE['echarts.min.js'].replace(/<\/script/gi, '<\\/script')
  const gl = spec.needsGL ? LIB_CACHE['echarts-gl.min.js'].replace(/<\/script/gi, '<\\/script') : ''
  const d3 = spec.needsD3 ? LIB_CACHE['d3-hierarchy.min.js'].replace(/<\/script/gi, '<\\/script') : ''
  const glTag = gl ? `\n<script>${gl}</script>` : ''
  const d3Tag = d3 ? `\n<script>${d3}</script>` : ''
  const darkClass = spec.theme === 'dark' ? ' dark' : ''
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(spec.title)}</title>
<style>
  :root { --bg:#f6f8fb; --card:#fff; --ink:#1f2b3d; --muted:#64748b; --line:#e3e9f2; --accent:#4f8cff; }
  body.dark { --bg:#121826; --card:#1e2637; --ink:#e6edf7; --muted:#9aa8bd; --line:#33405a; --accent:#6aa5ff; }
  * { box-sizing:border-box; }
  body { margin:0; font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,"PingFang SC","Microsoft YaHei",sans-serif; background:var(--bg); color:var(--ink); }
  header { display:flex; align-items:center; gap:10px; padding:16px 24px 8px; flex-wrap:wrap; }
  h1 { font-size:19px; margin:0; flex:1; }
  .toolbar { display:flex; gap:8px; align-items:center; padding:0 24px 12px; flex-wrap:wrap; }
  button, select { font:inherit; font-size:13px; padding:7px 12px; border-radius:8px; border:1px solid var(--line); background:var(--card); color:var(--ink); cursor:pointer; }
  button:hover, select:hover { border-color:var(--accent); }
  button.primary { background:var(--accent); color:#fff; border-color:var(--accent); }
  button.on { background:var(--accent); color:#fff; }
  .card { background:var(--card); border:1px solid var(--line); border-radius:14px; margin:0 24px 18px; padding:12px; box-shadow:0 6px 20px rgba(20,40,80,.05); }
  #chart { width:100%; height:${spec.height}px; max-width:${spec.width}px; margin:0 auto; }
  .hint { font-size:12px; color:var(--muted); margin:0 24px 8px; }
  .err { color:#e5484d; font-size:12px; min-height:16px; margin:0 24px 8px; }
  .status { color:#2f9e44; font-size:12px; }
  textarea { width:100%; min-height:300px; font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace; font-size:12px; line-height:1.5; padding:12px; border-radius:10px; border:1px solid var(--line); background:var(--bg); color:var(--ink); resize:vertical; }
  #editor { display:none; }
  .sr-only { position:absolute; width:1px; height:1px; overflow:hidden; clip:rect(0,0,0,0); }
  @media (prefers-reduced-motion: reduce) { * { animation-duration:.001ms !important; transition-duration:.001ms !important; } }
</style>
</head>
<body class="${darkClass.trim()}">
<header><h1>${esc(spec.title)}</h1></header>
<div class="toolbar">
  <button class="primary" id="toggle-edit" aria-label="Edit the chart option JSON">Edit option</button>
  ${spec.needsGL ? '' : '<button id="renderer" title="Toggle SVG / Canvas renderer">Renderer: SVG</button>'}
  <button id="theme-btn" title="Toggle light / dark theme">Theme</button>
  ${spec.needsD3 ? '<select id="layout" aria-label="Tree layout direction"><option value="tb">Layout: top-down</option><option value="lr">Layout: left-right</option><option value="radial">Layout: radial</option></select>' : ''}
  <button id="png">PNG</button>
  <button id="svg">SVG</button>
  <button id="save-html" title="Save current state as a new self-contained HTML">Save HTML</button>
  <button id="reset">Reset</button>
  <span class="status" id="status"></span>
</div>
<p class="hint">Self-contained chart — no network needed. Edit the live ECharts option and Apply; "Save HTML" writes your edits into a fresh standalone file.</p>
<div class="err" id="err" role="status" aria-live="polite"></div>
<div class="card"><div id="chart" role="img" aria-label="${esc(spec.title)}"></div></div>
<div class="card" id="editor">
  <label class="sr-only" for="json">ECharts option JSON</label>
  <textarea id="json" spellcheck="false" aria-label="ECharts option JSON"></textarea>
  <div class="toolbar" style="padding:10px 0 0">
    <button class="primary" id="apply">Apply</button>
    <button id="download-json">Download JSON</button>
  </div>
</div>
<script>${ec}</script>${glTag}${d3Tag}
<script>
(function () {
  "use strict";
  var INITIAL = ${inlineJson(spec.option)};
  var TREE_DATA = ${spec.treeData ? inlineJson(spec.treeData) : 'null'};
  var TREE_EDGES = ${spec.treeEdges ? inlineJson(spec.treeEdges) : 'null'};
  var TREE_DIR = ${spec.treeDirection ? JSON.stringify(spec.treeDirection) : 'null'};
  var current = JSON.parse(JSON.stringify(INITIAL));
  var renderer = ${spec.needsGL ? "'canvas'" : "'svg'"}; // ECharts-GL requires the Canvas renderer
  var dark = ${spec.theme === 'dark' ? 'true' : 'false'};
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var chartEl = document.getElementById('chart');
  var errEl = document.getElementById('err');
  var statusEl = document.getElementById('status');
  var textarea = document.getElementById('json');
  var editor = document.getElementById('editor');
  var chart = echarts.init(chartEl, null, { renderer: renderer });

  // d3-hierarchy tidy-tree layout, computed in-page so "Edit option" stays live.
  function layoutTree(mode) {
    if (!TREE_DATA || !window.d3) return;
    try {
      var root = d3.stratify().id(function (d) { return d.id; }).parentId(function (d) { return d.parentId; })(TREE_DATA);
      var W = ${spec.width}, H = ${spec.height};
      var nodes = [];
      if (mode === 'radial') {
        d3.tree().size([2 * Math.PI, Math.min(W, H) * 0.38])(root);
        var cx = W / 2, cy = H / 2 + 10;
        root.each(function (d) {
          nodes.push({ name: d.data.label, x: cx + d.y * Math.cos(d.x - Math.PI / 2), y: cy + d.y * Math.sin(d.x - Math.PI / 2) });
        });
      } else {
        // Fit the tree to the canvas with d3.tree().size(), so deep chains stay
        // inside the viewport instead of being stretched by ECharts auto-fit.
        var innerW = Math.max(200, W - 200), innerH = Math.max(200, H - 160);
        d3.tree().size(mode === 'lr' ? [innerH, innerW] : [innerW, innerH])(root);
        var isChain = true
        root.each(function (d) { if (d.children && d.children.length > 1) isChain = false })
        var idx = 0
        root.each(function (d) {
          var sway = isChain ? ((idx % 3) - 1) * 45 : 0
          var nx = mode === 'lr' ? d.y + 90 : d.x + 100 + sway
          var ny = mode === 'lr' ? d.x + 80 + sway : d.y + 80
          idx++
          nodes.push({ name: d.data.label, x: nx, y: ny })
        })
      }
      var byName = {};
      nodes.forEach(function (n) { byName[n.name] = n; });
      var links = (TREE_EDGES || []).map(function (e) {
        var a = byName[e.source], b = byName[e.target]; if (!a || !b) return null;
        return {
          source: a.name, target: b.name,
          lineStyle: { color: dark ? '#9aa8bd' : '#64748b', curveness: mode === 'radial' ? 0.35 : 0.1 },
          label: e.label !== undefined ? { show: true, formatter: e.label, color: dark ? '#9aa8bd' : '#64748b' } : undefined
        };
      }).filter(Boolean);
      var s = current.series && current.series[0];
      if (s && s.type === 'graph') {
        s.layout = 'none';
        s.data = s.data.map(function (d, i) { var p = nodes[i] || { x: 0, y: 0 }; return Object.assign({}, d, { x: p.x, y: p.y }); });
        s.links = links;
      }
    } catch (e) { errEl.textContent = 'Tree layout error: ' + e.message; }
  }

  function render(opt) {
    try {
      errEl.textContent = ''; statusEl.textContent = '';
      chart.setOption(opt, { notMerge: true, lazyUpdate: reduced });
    } catch (e) { errEl.textContent = 'Option error: ' + e.message; }
  }
  function download(name, data) {
    var a = document.createElement('a'); a.href = data; a.download = name;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
  }
  function safeName() {
    var t = (current.title && current.title[0] && current.title[0].text) || 'chart';
    return String(t).replace(/[^a-z0-9_-]+/gi, '_');
  }
  var COLOR_SWAP = { '#1f2b3d': ['#e6edf7', '#1f2b3d'], '#64748b': ['#9aa8bd', '#64748b'], '#e3e9f2': ['#33405a', '#e3e9f2'], '#ffffff': ['#1e2637', '#ffffff'], '#f6f8fb': ['#121826', '#f6f8fb'], 'transparent': ['#121826', 'transparent'], '#1e2637': ['#ffffff', '#1e2637'], '#171f2e': ['#f6f8fb', '#171f2e'], '#9aa8bd': ['#64748b', '#9aa8bd'], '#33405a': ['#e3e9f2', '#33405a'], '#e6edf7': ['#1f2b3d', '#e6edf7'] };
  function swapColors(o, toDark) {
    if (Array.isArray(o)) { o.forEach(function (v) { swapColors(v, toDark); }); return; }
    if (!o || typeof o !== 'object') return;
    Object.keys(o).forEach(function (k) {
      var v = o[k];
      if (typeof v === 'string' && COLOR_SWAP[v]) o[k] = COLOR_SWAP[v][toDark ? 0 : 1];
      else swapColors(v, toDark);
    });
  }
  if (TREE_DIR) { layoutTree(TREE_DIR); var sel = document.getElementById('layout'); if (sel) sel.value = TREE_DIR; }
  render(current);

  document.getElementById('toggle-edit').onclick = function () {
    var open = editor.style.display === 'block'; editor.style.display = open ? 'none' : 'block';
    if (!open) textarea.value = JSON.stringify(current, null, 2);
    this.textContent = open ? 'Edit option' : 'Close editor';
  };
  document.getElementById('apply').onclick = function () {
    try {
      current = JSON.parse(textarea.value);
      if (TREE_DIR) layoutTree((document.getElementById('layout') || {}).value || TREE_DIR);
      render(current); statusEl.textContent = 'Applied ✓';
    } catch (e) { errEl.textContent = 'Invalid JSON: ' + e.message; statusEl.textContent = ''; }
  };
  document.getElementById('reset').onclick = function () {
    current = JSON.parse(JSON.stringify(INITIAL));
    textarea.value = JSON.stringify(current, null, 2);
    if (TREE_DIR) layoutTree(TREE_DIR);
    render(current);
  };
  var rb = document.getElementById('renderer');
  if (rb) rb.onclick = function () {
    renderer = renderer === 'svg' ? 'canvas' : 'svg';
    chart.dispose(); chart = echarts.init(chartEl, null, { renderer: renderer }); render(current);
    this.textContent = 'Renderer: ' + (renderer === 'svg' ? 'SVG' : 'Canvas');
  };
  document.getElementById('theme-btn').onclick = function () {
    dark = !dark; document.body.className = dark ? 'dark' : '';
    var next = JSON.parse(JSON.stringify(current)); swapColors(next, dark); current = next;
    if (TREE_DIR) layoutTree((document.getElementById('layout') || {}).value || TREE_DIR);
    render(current);
  };
  var layoutSel = document.getElementById('layout');
  if (layoutSel) layoutSel.onchange = function () { layoutTree(this.value); render(current); };
  document.getElementById('png').onclick = function () { download(safeName() + '.png', chart.getDataURL({ pixelRatio: 2, backgroundColor: dark ? '#121826' : '#ffffff' })); };
  document.getElementById('svg').onclick = function () {
    if (renderer !== 'svg') { errEl.textContent = 'SVG export requires the SVG renderer (3D charts use Canvas — use PNG instead)'; return; }
    var svg = chartEl.querySelector('svg'); if (!svg) return;
    download(safeName() + '.svg', 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(svg)));
  };
  document.getElementById('download-json').onclick = function () { download(safeName() + '.json', 'data:application/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(current, null, 2))); };
  document.getElementById('save-html').onclick = function () {
    var html = document.documentElement.outerHTML;
    var init = JSON.stringify(current).replace(/</g, '\\\\u003c');
    var out = html.replace(/var INITIAL = [\\s\\S]*?;\\n/, 'var INITIAL = ' + init + ';\\n');
    download(safeName() + '.html', 'data:text/html;charset=utf-8,' + encodeURIComponent(out));
  };
  textarea.value = JSON.stringify(current, null, 2);

  if (window.ResizeObserver) new ResizeObserver(function () { chart.resize(); }).observe(chartEl);
  else window.addEventListener('resize', function () { chart.resize(); });
})();
</script>
</body>
</html>
`
}

function chartTool(ctx) {
  return {
    name: 'chart',
    description: 'Generate a self-contained interactive chart/diagram as a single HTML file with ECharts inlined (no CDN, opens offline). Advanced rendering: SVG/Canvas toggle, dataZoom, brush, toolbox, large-data sampling, responsive/theme, and an in-page option editor with PNG/SVG/JSON/HTML export. Kinds: bar, stacked, line, area, pie, doughnut, scatter, radar, gauge, funnel, heatmap, candlestick, boxplot, flow, mindmap, graph, sankey, treemap, sunburst, plus WebGL 3D bar3D/scatter3D/surface/globe (ECharts-GL inlined). Tree diagrams use d3-hierarchy tidy/radial layouts. A raw `option` escape hatch covers any other ECharts chart.',
    parameters: {
      kind: {
        type: 'string', enum: Object.keys(KIND_LABELS),
        description: 'Chart/diagram type. Data: bar/line/area/pie/doughnut/scatter/radar/gauge/funnel/heatmap/candlestick/boxplot/stacked. Diagrams: flow/mindmap/graph/sankey/treemap/sunburst. WebGL 3D: bar3D/scatter3D/surface/globe.',
        default: 'bar',
      },
      title: { type: 'string', description: 'Chart title.' },
      labels: { type: 'array', items: { type: 'string' }, description: 'Categories for data charts, slice names for pie/doughnut/funnel, x categories for heatmap, 3D x axis.' },
      series: { type: 'array', description: 'Data series: {name, data: number[]} or {name, points: [[x,y],...]} for scatter/candlestick/boxplot/3D.', items: { type: 'object', additionalProperties: true } },
      nodes: { type: 'array', description: 'Nodes for diagrams/3D: {id, label?, group?, x?, y?, value?}.', items: { type: 'object', additionalProperties: true } },
      edges: { type: 'array', description: 'Edges for diagrams: {from, to, label?, value?} using node ids.', items: { type: 'object', additionalProperties: true } },
      matrix: { type: 'array', description: '2D number array for heatmap: matrix[row][col].' },
      yLabels: { type: 'array', items: { type: 'string' }, description: 'Row labels for heatmap.' },
      value: { type: 'number', description: 'Value for gauge charts.' },
      max: { type: 'number', description: 'Maximum for gauge charts. Defaults to 100.' },
      unit: { type: 'string', description: 'Unit suffix shown in gauge detail.' },
      direction: { type: 'string', enum: ['tb', 'lr'], description: 'Tree layout direction for flow/mindmap.', default: 'tb' },
      theme: { type: 'string', enum: ['light', 'dark'], description: 'Color theme.', default: 'light' },
      colors: { type: 'array', items: { type: 'string' }, description: 'Custom series/node colors as CSS hex.' },
      width: { type: 'number', description: 'Chart width in px (320-2400). Defaults to 900.' },
      height: { type: 'number', description: 'Chart height in px (280-1800). Defaults to 560.' },
      legend: { type: 'boolean', description: 'Show legend. Defaults to true.' },
      xLabel: { type: 'string', description: 'X axis name.' },
      yLabel: { type: 'string', description: 'Y axis name.' },
      option: { type: 'object', additionalProperties: true, description: 'Escape hatch: a complete raw ECharts option. When given, it is used directly and convenience fields are ignored (except title/theme/width/height).' },
      spec: { type: 'object', additionalProperties: true, description: 'Alternative wrapper: pass all chart fields in one object. When given, individual fields are ignored.' },
      output: { type: 'string', required: true, description: 'Output .html file path. Relative paths resolve against the session working directory.' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        required: ['path', 'kind', 'bytes', 'title', 'portable'],
        properties: {
          path: { type: 'string', description: 'Absolute path of the generated HTML file.' },
          kind: { type: 'string', description: 'Chart kind rendered.' },
          bytes: { type: 'integer', description: 'File size in bytes.' },
          title: { type: 'string', description: 'Chart title.' },
          portable: { type: 'boolean', description: 'Always true: fully self-contained HTML.' },
        },
      },
      render: (_a, v) => [{ type: 'text', text: `Chart (${v.kind}) written to ${v.path} (${v.bytes} bytes). Self-contained HTML with inlined ECharts${v.kind.includes('3D') || v.kind === 'surface' || v.kind === 'globe' ? ' + ECharts-GL' : ''}; open it in any browser.` }],
    },
    async execute(args, exec) {
      await loadLib('echarts.min.js')
      const specArg = coerce(args.spec, undefined)
      const raw = isRecord(specArg) ? specArg : args
      const spec = normalizeSpec(raw)
      if (spec.needsGL) await loadLib('echarts-gl.min.js')
      if (spec.needsD3) await loadLib('d3-hierarchy.min.js')
      const outputPath = await resolveOutputPath(ctx, exec, args.output)
      const html = buildHtml(spec)
      const target = await ctx.fs.resolve(outputPath, { signal: exec.signal })
      const policy = ctx.sandboxPolicy?.resolve(exec.agent ? { session: exec.agent.session } : {})
      await ctx.fs.writeText(target, html, undefined, exec.signal, policy)
      return { path: target.displayPath, kind: spec.kind, bytes: Buffer.byteLength(html, 'utf8'), title: spec.title, portable: true }
    },
    presentCall: (args) => ({ card: 'generic', title: `Generate ${args.kind || (isRecord(args.spec) ? args.spec.kind : 'chart') || 'chart'} chart`, kind: 'edit' }),
  }
}

export const name = 'chart-tools'
export const inject = ['tools', 'fs', 'workingDirectory', 'sandboxPolicy']
export function apply(ctx) { ctx.tools.register(chartTool(ctx)) }
