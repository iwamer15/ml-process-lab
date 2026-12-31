/**
 * プラグインのレポートを描く汎用グラフ（SVG・ライブラリなし）。
 * 系列色は固定順（青 → 橙 → 緑）。単色の濃淡は青、正負のある値は 青 − 灰 − 赤。
 */
import { useMemo, useState, type ReactNode } from 'react'
import type { Report, ReportItem } from '../types'
import ui from '../ui.module.css'
import s from './Charts.module.css'

export const SERIES = ['var(--s1)', 'var(--s2)', 'var(--s3)']   // 明るい表示と暗い表示で値を変える（index.css）
const W = 420, H = 220
const M = { l: 68, r: 12, t: 10, b: 42 }
const IW = W - M.l - M.r, IH = H - M.t - M.b

export function fmt(v: unknown): string {
  if (v === null || v === undefined) return '—'
  if (typeof v !== 'number') return String(v)
  if (!Number.isFinite(v)) return '—'
  if (Number.isInteger(v)) return v.toLocaleString()
  const a = Math.abs(v)
  if (a !== 0 && (a >= 1e6 || a < 1e-3)) return v.toExponential(2)
  return Number(v.toPrecision(4)).toString()
}

function ticks(lo: number, hi: number, n = 5): number[] {
  if (!(hi > lo)) return [lo]
  const raw = (hi - lo) / n
  const p = Math.pow(10, Math.floor(Math.log10(raw)))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * p).find((x) => x >= raw) ?? raw
  const out: number[] = []
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-6; v += step) out.push(Number(v.toPrecision(10)))
  return out
}

/** SVG の文字を、使える幅（px）に収まる長さで切る（全角は半角の約 2 倍） */
function cut(l: string, px: number): string {
  let w = 0
  for (let i = 0; i < l.length; i++) {
    w += l.charCodeAt(i) > 0xff ? 13 : 7.4
    if (w > px) return l.slice(0, Math.max(1, i - 1)) + '…'
  }
  return l
}

interface Tip { x: number; y: number; html: ReactNode }

function Frame({ title, children, legend, tip, xlabel, ylabel, extra }: {
  title: string; children: ReactNode; legend?: { name: string; color: string }[]
  tip: Tip | null; xlabel?: string; ylabel?: string; extra?: ReactNode
}) {
  return (
    <figure className={s.chart}>
      <figcaption className={s.title}>{title}</figcaption>
      {extra}
      {legend && legend.length > 1 && (
        <div className={s.legend}>{legend.map((l) => <span key={l.name}><i style={{ background: l.color }} />{l.name}</span>)}</div>
      )}
      <div className={s.plot}>
        <svg viewBox={`0 0 ${W} ${H}`} className={s.svg}>
          {children}
          {xlabel && <text x={M.l + IW / 2} y={H - 3} className={s.axisLabel} textAnchor="middle">{cut(xlabel, IW)}</text>}
          {ylabel && <text x={12} y={M.t + IH / 2} className={s.axisLabel} textAnchor="middle" transform={`rotate(-90 12 ${M.t + IH / 2})`}>{cut(ylabel, IH)}</text>}
        </svg>
        {tip && <div className={s.tip} style={{ left: `${(tip.x / W) * 100}%`, top: `${(tip.y / H) * 100}%` }}>{tip.html}</div>}
      </div>
    </figure>
  )
}

function Axes({ xs, ys, sx, sy, xfmt }: { xs: number[]; ys: number[]; sx: (v: number) => number; sy: (v: number) => number; xfmt?: (v: number) => string }) {
  return (
    <g>
      {ys.map((v) => (
        <g key={`y${v}`}>
          <line x1={M.l} x2={M.l + IW} y1={sy(v)} y2={sy(v)} className={s.gridLine} />
          <text x={M.l - 6} y={sy(v) + 3.5} className={s.tick} textAnchor="end">{fmt(v)}</text>
        </g>
      ))}
      {xs.map((v) => <text key={`x${v}`} x={sx(v)} y={M.t + IH + 16} className={s.tick} textAnchor="middle">{xfmt ? xfmt(v) : fmt(v)}</text>)}
      <line x1={M.l} x2={M.l + IW} y1={M.t + IH} y2={M.t + IH} className={s.axis} />
    </g>
  )
}

// ── ヒストグラム ──────────────────────────
function Hist({ it }: { it: ReportItem }) {
  const [tip, setTip] = useState<Tip | null>(null)
  const edges = it.edges as number[]
  const series = it.series as { name: string; counts: number[] }[]
  const density = Boolean(it.density)
  const vals = series.map((x) => { const t = x.counts.reduce((a, b) => a + b, 0) || 1; return x.counts.map((c) => (density ? (c / t) * 100 : c)) })
  const lo = edges[0], hi = edges[edges.length - 1]
  const ymax = Math.max(...vals.flat(), 1e-9)
  const sx = (v: number) => M.l + ((v - lo) / (hi - lo || 1)) * IW
  const sy = (v: number) => M.t + IH - (v / ymax) * IH
  const bw = IW / (edges.length - 1)
  return (
    <Frame title={it.title} tip={tip} xlabel={String(it.xlabel ?? '')} ylabel={density ? '割合 %' : '点数'}
      legend={series.map((x, i) => ({ name: x.name, color: SERIES[i % 3] }))}>
      <Axes xs={ticks(lo, hi)} ys={ticks(0, ymax, 4)} sx={sx} sy={sy} />
      {series.length === 1
        ? vals[0].map((v, i) => v > 0 && <rect key={i} x={sx(edges[i]) + 0.5} y={sy(v)} width={Math.max(bw - 1, 0.5)} height={M.t + IH - sy(v)} rx={Math.min(2, bw / 4)} fill={SERIES[0]} />)
        : vals.map((vs, si) => <path key={si} fill="none" stroke={SERIES[si % 3]} strokeWidth={2}
          d={vs.map((v, i) => `${i ? 'L' : 'M'}${sx(edges[i])},${sy(v)}H${sx(edges[i + 1])}`).join('')} />)}
      {vals[0].map((_, i) => (
        <rect key={`h${i}`} x={sx(edges[i])} y={M.t} width={bw} height={IH} fill="transparent"
          onMouseEnter={() => setTip({ x: sx(edges[i]) + bw / 2, y: M.t + 4, html: <><b>{fmt(edges[i])} 〜 {fmt(edges[i + 1])}</b>
            {series.map((x, si) => <div key={si}>{series.length > 1 && <i style={{ background: SERIES[si % 3] }} />}{x.name}: {fmt(vals[si][i])}{density ? ' %' : ' 点'}</div>)}</> })}
          onMouseLeave={() => setTip(null)} />
      ))}
    </Frame>
  )
}

/** 処理前・処理後をそれぞれの軸で並べる（範囲が変わる変換の比較用） */
function HistPair({ it }: { it: ReportItem }) {
  const panels = it.panels as { name: string; edges: number[]; counts: number[]; mean: number; std: number }[]
  return (
    <figure className={`${s.chart} ${s.wide}`}>
      <figcaption className={s.title}>{it.title}</figcaption>
      <div className={s.pair}>
        {panels.map((p, i) => (
          <div key={p.name}>
            <div className={s.pairHead}><i style={{ background: SERIES[i] }} /><b>{p.name}</b> 平均 {fmt(p.mean)}・標準偏差 {fmt(p.std)}</div>
            <MiniHist edges={p.edges} counts={p.counts} color={SERIES[i]} />
          </div>
        ))}
      </div>
    </figure>
  )
}

function MiniHist({ edges, counts, color }: { edges: number[]; counts: number[]; color: string }) {
  const [tip, setTip] = useState<Tip | null>(null)
  const lo = edges[0], hi = edges[edges.length - 1], ymax = Math.max(...counts, 1)
  const sx = (v: number) => M.l + ((v - lo) / (hi - lo || 1)) * IW
  const sy = (v: number) => M.t + IH - (v / ymax) * IH
  const bw = IW / (edges.length - 1)
  return (
    <div className={s.plot}>
      <svg viewBox={`0 0 ${W} ${H}`} className={s.svg}>
        <Axes xs={ticks(lo, hi, 4)} ys={ticks(0, ymax, 3)} sx={sx} sy={sy} />
        {counts.map((c, i) => c > 0 && <rect key={i} x={sx(edges[i]) + 0.5} y={sy(c)} width={Math.max(bw - 1, 0.5)} height={M.t + IH - sy(c)} fill={color} rx={1.5} />)}
        {counts.map((c, i) => <rect key={`h${i}`} x={sx(edges[i])} y={M.t} width={bw} height={IH} fill="transparent"
          onMouseEnter={() => setTip({ x: sx(edges[i]) + bw / 2, y: M.t + 4, html: <><b>{fmt(edges[i])} 〜 {fmt(edges[i + 1])}</b><div>{c.toLocaleString()} 点</div></> })}
          onMouseLeave={() => setTip(null)} />)}
      </svg>
      {tip && <div className={s.tip} style={{ left: `${(tip.x / W) * 100}%`, top: `${(tip.y / H) * 100}%` }}>{tip.html}</div>}
    </div>
  )
}

// ── 箱ひげ図 ─────────────────────────────
function Box({ it }: { it: ReportItem }) {
  const boxes = it.boxes as { name: string; min: number; p1: number; q1: number; med: number; q3: number; p99: number; max: number; mean: number }[]
  const [tip, setTip] = useState<Tip | null>(null)
  if (!boxes.length) return null
  const lo = Math.min(...boxes.map((b) => b.min)), hi = Math.max(...boxes.map((b) => b.max))
  const rowH = Math.max(20, Math.min(28, 200 / boxes.length))
  const h = boxes.length * rowH + 30
  const L = 150, R = 20, w = W - L - R
  const sx = (v: number) => L + ((v - lo) / (hi - lo || 1)) * w
  return (
    <figure className={s.chart}>
      <figcaption className={s.title}>{it.title}</figcaption>
      <div className={s.plot}>
        <svg viewBox={`0 0 ${W} ${h}`} className={s.svg}>
          {ticks(lo, hi, 5).map((v) => <g key={v}><line x1={sx(v)} x2={sx(v)} y1={4} y2={h - 22} className={s.gridLine} />
            <text x={sx(v)} y={h - 8} className={s.tick} textAnchor="middle">{fmt(v)}</text></g>)}
          {lo < 0 && hi > 0 && <line x1={sx(0)} x2={sx(0)} y1={4} y2={h - 22} className={s.axis} />}
          {boxes.map((b, i) => {
            const y = 6 + i * rowH, c = y + rowH / 2 - 2, bh = rowH * 0.55
            return (
              <g key={b.name} onMouseEnter={() => setTip({ x: sx(b.med), y: y, html: <><b>{b.name}</b>
                <div>最小 {fmt(b.min)} / 最大 {fmt(b.max)}</div><div>Q1 {fmt(b.q1)}・中央値 {fmt(b.med)}・Q3 {fmt(b.q3)}</div><div>平均 {fmt(b.mean)}</div></> })}
                onMouseLeave={() => setTip(null)}>
                <rect x={0} y={y} width={W} height={rowH} fill="transparent" />
                <text x={L - 6} y={c + 4} className={s.tick} textAnchor="end">{cut(b.name, L - 12)}</text>
                <line x1={sx(b.p1)} x2={sx(b.p99)} y1={c} y2={c} className={s.whisker} />
                <line x1={sx(b.min)} x2={sx(b.max)} y1={c} y2={c} className={s.whisker} strokeOpacity={0.6} strokeDasharray="2 2" />
                <rect x={sx(b.q1)} y={c - bh / 2} width={Math.max(1.5, sx(b.q3) - sx(b.q1))} height={bh} rx={3} fill={SERIES[0]} fillOpacity={0.25} stroke={SERIES[0]} />
                <line x1={sx(b.med)} x2={sx(b.med)} y1={c - bh / 2} y2={c + bh / 2} stroke={SERIES[0]} strokeWidth={2} />
              </g>
            )
          })}
        </svg>
        {tip && <div className={s.tip} style={{ left: `${(tip.x / W) * 100}%`, top: `${(tip.y / h) * 100}%` }}>{tip.html}</div>}
      </div>
      <div className={s.hint}>箱 = 25〜75%（中央の半分）、太線 = 中央値、ひげ = 1〜99%、点線 = 最小〜最大</div>
    </figure>
  )
}

// ── 折れ線 ────────────────────────────────
export function Line({ it }: { it: ReportItem }) {
  const [hover, setHover] = useState<number | null>(null)
  const xs = it.x as number[]
  const series = it.series as { name: string; y: (number | null)[] }[]
  if (!xs.length) return <figure className={s.chart}><figcaption className={s.title}>{it.title}</figcaption><div className={s.hint}>データ待ち…</div></figure>
  const ys = series.flatMap((x) => x.y).filter((v): v is number => v !== null)
  const xlo = Math.min(...xs), xhi = Math.max(...xs)
  let ylo = Math.min(...ys), yhi = Math.max(...ys)
  if (ylo > 0 && ylo < (yhi - ylo) * 0.6) ylo = 0
  if (yhi <= ylo) yhi = ylo + 1
  const sx = (v: number) => M.l + (xhi > xlo ? ((v - xlo) / (xhi - xlo)) * IW : IW / 2)
  const sy = (v: number) => M.t + IH - ((v - ylo) / (yhi - ylo)) * IH
  const tip: Tip | null = hover === null ? null : {
    x: sx(xs[hover]), y: M.t + 4, html: <><b>{String(it.xlabel || 'x')}: {fmt(xs[hover])}</b>
      {series.map((x, i) => <div key={i}><i style={{ background: SERIES[i % 3] }} />{x.name}: {fmt(x.y[hover])}</div>)}</>,
  }
  return (
    <Frame title={it.title} tip={tip} xlabel={String(it.xlabel ?? '')} ylabel={String(it.ylabel ?? '')}
      legend={series.map((x, i) => ({ name: x.name, color: SERIES[i % 3] }))}>
      <Axes xs={ticks(xlo, xhi)} ys={ticks(ylo, yhi, 4)} sx={sx} sy={sy} />
      {ylo < 0 && yhi > 0 && <line x1={M.l} x2={M.l + IW} y1={sy(0)} y2={sy(0)} className={s.axis} />}
      {series.map((x, si) => {
        const pts = xs.map((v, i) => [v, x.y[i]] as const).filter(([, y]) => y !== null)
        return <g key={si}>
          <path fill="none" stroke={SERIES[si % 3]} strokeWidth={2} strokeLinejoin="round" d={pts.map(([a, b], i) => `${i ? 'L' : 'M'}${sx(a)},${sy(b as number)}`).join('')} />
          {pts.length <= 15 && pts.map(([a, b], i) => <circle key={i} cx={sx(a)} cy={sy(b as number)} r={3.5} fill={SERIES[si % 3]} className={s.dotLine} />)}
        </g>
      })}
      {hover !== null && <line x1={sx(xs[hover])} x2={sx(xs[hover])} y1={M.t} y2={M.t + IH} className={s.cross} />}
      <rect x={M.l} y={M.t} width={IW} height={IH} fill="transparent"
        onMouseMove={(e) => {
          const r = (e.currentTarget as SVGRectElement).getBoundingClientRect()
          const vx = xlo + ((e.clientX - r.left) / r.width) * (xhi - xlo)
          let b = 0; xs.forEach((x, i) => { if (Math.abs(x - vx) < Math.abs(xs[b] - vx)) b = i }); setHover(b)
        }} onMouseLeave={() => setHover(null)} />
    </Frame>
  )
}

// ── 横棒 ──────────────────────────────────
function Bar({ it }: { it: ReportItem }) {
  const items = (it.items as { label: string; value: number | null }[]).slice(0, 40)
  const vals = items.map((i) => i.value ?? 0)
  const signed = Boolean(it.signed) || vals.some((v) => v < 0)
  const amax = Math.max(...vals.map(Math.abs), 1e-12)
  return (
    <figure className={s.chart}>
      <figcaption className={s.title}>{it.title}</figcaption>
      <div className={s.bars}>
        {items.map((x) => {
          const v = x.value ?? 0, w = (Math.abs(v) / amax) * (signed ? 50 : 100)
          return (
            <div key={x.label} className={s.barRow} title={`${x.label}: ${fmt(x.value)} ${it.unit ?? ''}`}>
              <span className={s.barLabel}>{x.label}</span>
              <span className={s.barTrack}>
                {signed && <span className={s.barZero} />}
                <span className={s.bar} style={{ width: `${w}%`, left: signed ? (v >= 0 ? '50%' : `${50 - w}%`) : 0, background: signed && v < 0 ? SERIES[1] : SERIES[0] }} />
              </span>
              <span className={s.barValue}>{fmt(x.value)}</span>
            </div>
          )
        })}
      </div>
      {signed && <div className={s.hint}>青 = プラス / 橙 = マイナス</div>}
    </figure>
  )
}

// ── ヒートマップ ──────────────────────────
const NEG = [42, 120, 214], MID = [226, 228, 232], POS = [227, 73, 72]
function divColor(t: number) {
  const x = Math.max(-1, Math.min(1, t)), [a, b, w] = x < 0 ? [MID, NEG, -x] : [MID, POS, x]
  return `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * w)).join(',')})`
}

function Heatmap({ it }: { it: ReportItem }) {
  const [tip, setTip] = useState<Tip | null>(null)
  const m = it.matrix as number[][]
  const xl = it.xlabels as string[] | null, yl = it.ylabels as string[] | null
  const xe = it.xedges as number[] | null, ye = it.yedges as number[] | null
  const ny = m.length, nx = m[0]?.length ?? 0
  const labeled = !!xl
  const L = labeled ? 128 : M.l, T = M.t, B = labeled ? 96 : M.b
  const w = W - L - M.r, h = labeled ? Math.min(440, Math.max(140, ny * 22)) : IH
  const HH = h + T + B
  const cw = w / nx, ch = h / ny
  const flat = m.flat().filter((v) => v !== null)
  const amax = Math.max(...flat.map(Math.abs), 1e-12)
  const cmax = Math.max(...flat, 1)
  const color = (v: number) => it.diverging ? divColor(v / amax) : SERIES[0]
  const op = (v: number) => it.diverging ? 1 : (it.log ? Math.log1p(v) / Math.log1p(cmax) : v / cmax) * 0.88 + (v > 0 ? 0.12 : 0)
  return (
    <figure className={`${s.chart} ${labeled && nx > 8 ? s.wide : ''}`}>
      <figcaption className={s.title}>{it.title}</figcaption>
      <div className={s.plot}>
        <svg viewBox={`0 0 ${W} ${HH}`} className={s.svg}>
          {m.map((row, yi) => row.map((v, xi) => (v !== null && (it.diverging || v > 0)) && (
            <rect key={`${xi}-${yi}`} x={L + xi * cw} y={labeled ? T + yi * ch : T + h - (yi + 1) * ch} width={cw + 0.3} height={ch + 0.3}
              fill={color(v)} fillOpacity={op(v)}
              onMouseEnter={() => setTip({ x: L + (xi + 0.5) * cw, y: labeled ? T + yi * ch : T + h - (yi + 1) * ch, html: labeled
                ? <><b>{yl?.[yi]} × {xl?.[xi]}</b><div>{fmt(v)}</div></>
                : <><b>{v.toLocaleString()} 点</b><div>{String(it.xlabel)} {fmt(xe![xi])}〜{fmt(xe![xi + 1])}</div><div>{String(it.ylabel)} {fmt(ye![yi])}〜{fmt(ye![yi + 1])}</div></> })}
              onMouseLeave={() => setTip(null)} />
          )))}
          {labeled && nx * ny <= 400 && m.map((row, yi) => row.map((v, xi) => (
            <text key={`t${xi}-${yi}`} x={L + (xi + 0.5) * cw} y={T + (yi + 0.5) * ch + 3} className={s.cellText} textAnchor="middle"
              fill={Math.abs(v) / amax > 0.6 ? '#fff' : '#1d2330'}>{cw > 42 ? fmt(v) : ''}</text>
          )))}
          {labeled ? <>
            {yl!.map((l, i) => <text key={l + i} x={L - 5} y={T + (i + 0.5) * ch + 3} className={s.tick} textAnchor="end">{cut(l, L - 12)}</text>)}
            {xl!.map((l, i) => <text key={l + i} x={0} y={0} className={s.tick} textAnchor="end"
              transform={`translate(${L + (i + 0.5) * cw},${T + h + 6}) rotate(-50)`}>{cut(l, 108)}</text>)}
          </> : <>
            {ticks(xe![0], xe![nx], 5).map((v) => <text key={`x${v}`} x={L + ((v - xe![0]) / (xe![nx] - xe![0])) * w} y={T + h + 16} className={s.tick} textAnchor="middle">{fmt(v)}</text>)}
            {ticks(ye![0], ye![ny], 4).map((v) => <text key={`y${v}`} x={L - 6} y={T + h - ((v - ye![0]) / (ye![ny] - ye![0])) * h + 3} className={s.tick} textAnchor="end">{fmt(v)}</text>)}
            <line x1={L} x2={L + w} y1={T + h} y2={T + h} className={s.axis} />
            {it.diag && <line x1={L} y1={T + h} x2={L + w} y2={T} className={s.diag} />}
            <text x={L + w / 2} y={HH - 3} className={s.axisLabel} textAnchor="middle">{String(it.xlabel)}</text>
            <text x={12} y={T + h / 2} className={s.axisLabel} textAnchor="middle" transform={`rotate(-90 12 ${T + h / 2})`}>{String(it.ylabel)}</text>
          </>}
        </svg>
        {tip && <div className={s.tip} style={{ left: `${(tip.x / W) * 100}%`, top: `${(tip.y / HH) * 100}%` }}>{tip.html}</div>}
      </div>
    </figure>
  )
}

// ── 散布図（列を選べる） ─────────────────────
function Points({ it }: { it: ReportItem }) {
  const groups = it.groups as Record<string, Record<string, number[]>>
  const gnames = Object.keys(groups)
  const [g, setG] = useState(gnames[0])
  const cols = Object.keys(groups[g] ?? {})
  const colorCol = it.color as string | null
  const axCols = cols.filter((c) => c !== colorCol)
  const [xc, setXc] = useState(axCols[0])
  const [yc, setYc] = useState(axCols[1] ?? axCols[0])
  const d = groups[g]
  const X = d?.[xc] ?? [], Y = d?.[yc] ?? [], C = colorCol ? d?.[colorCol] : null
  const [xlo, xhi] = [Math.min(...X), Math.max(...X)], [ylo, yhi] = [Math.min(...Y), Math.max(...Y)]
  const sx = (v: number) => M.l + ((v - xlo) / (xhi - xlo || 1)) * IW
  const sy = (v: number) => M.t + IH - ((v - ylo) / (yhi - ylo || 1)) * IH
  const cmin = C ? Math.min(...C) : 0, cmax = C ? Math.max(...C) : 1
  const sel = (v: string, f: (x: string) => void) => (
    <select className={`${ui.input} ${s.sel}`} value={v} onChange={(e) => f(e.target.value)}>{axCols.map((c) => <option key={c}>{c}</option>)}</select>
  )
  return (
    <Frame title={it.title} tip={null} xlabel={xc} ylabel={yc} extra={
      <div className={s.ctrl}>
        {gnames.length > 1 && <span className={ui.seg}>{gnames.map((n) => <button key={n} aria-pressed={n === g} onClick={() => setG(n)}>{n}</button>)}</span>}
        <label>横 {sel(xc, setXc)}</label><label>縦 {sel(yc, setYc)}</label>
        {gnames.length > 1 && <span className={s.hint}>軸の目盛りに注目（処理後は範囲がそろう）</span>}
      </div>}>
      <Axes xs={ticks(xlo, xhi)} ys={ticks(ylo, yhi, 4)} sx={sx} sy={sy} />
      {X.map((x, i) => <circle key={i} cx={sx(x)} cy={sy(Y[i])} r={1.6}
        fill={C ? `hsl(${220 - 220 * ((C[i] - cmin) / (cmax - cmin || 1))}, 75%, 48%)` : SERIES[0]} fillOpacity={0.55} />)}
    </Frame>
  )
}

// ── 表 ────────────────────────────────────
export function Table({ it }: { it: ReportItem }) {
  const [sort, setSort] = useState<{ i: number; asc: boolean } | null>(null)
  const cols = it.columns as string[]
  const rows = [...(it.rows as unknown[][])]
  if (sort) rows.sort((a, b) => {
    const x = a[sort.i], y = b[sort.i]
    const r = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'ja')
    return sort.asc ? r : -r
  })
  return (
    <figure className={`${s.chart} ${s.wide}`}>
      <figcaption className={s.title}>{it.title}<span className={s.count}>{rows.length} 行</span></figcaption>
      <div className={`${ui.scroll} ${s.tableScroll}`}>
        <table className={ui.table}>
          <thead><tr>{cols.map((c, i) => <th key={c} className={typeof (it.rows as unknown[][])[0]?.[i] === 'number' ? ui.num : ''} aria-sort={sort?.i === i ? (sort.asc ? 'ascending' : 'descending') : undefined}><button className={ui.sort} title="押すと並べ替え" onClick={() => setSort((x) => ({ i, asc: x?.i === i ? !x.asc : true }))}>{c}{sort?.i === i ? (sort.asc ? ' ▲' : ' ▼') : ''}</button></th>)}</tr></thead>
          <tbody>{rows.map((r, ri) => (
            <tr key={ri} className={it.highlight && r[0] === it.highlight ? s.hl : ''}>
              {r.map((c, ci) => <td key={ci} className={typeof c === 'number' ? ui.num : ''}>{fmt(c)}</td>)}
            </tr>
          ))}</tbody>
        </table>
      </div>
    </figure>
  )
}

export function Item({ it }: { it: ReportItem }) {
  switch (it.type) {
    case 'hist': return <Hist it={it} />
    case 'hist_pair': return <HistPair it={it} />
    case 'box': return <Box it={it} />
    case 'line': return <Line it={it} />
    case 'bar': return <Bar it={it} />
    case 'heatmap': return <Heatmap it={it} />
    case 'points': return <Points it={it} />
    case 'table': return <Table it={it} />
    default: return null
  }
}

export function ReportView({ report }: { report: Report }) {
  const groups = useMemo(() => [...new Set(report.items.filter((i) => i.group).map((i) => i.group!))], [report])
  const [g, setG] = useState<string | null>(null)
  const cur = g && groups.includes(g) ? g : groups[0]
  const plain = report.items.filter((i) => !i.group && i.type !== 'table')
  const tables = report.items.filter((i) => !i.group && i.type === 'table')
  const grouped = report.items.filter((i) => i.group === cur)
  return (
    <div className={s.report}>
      {report.summary.length > 0 && (
        <div className={s.summary}>{report.summary.map(([k, v]) => <div key={k} className={`${s.tile} ${String(v).length > 24 ? s.tileLong : ''}`}><span>{k}</span><b>{fmt(v)}</b></div>)}</div>
      )}
      {report.notes.map((n) => <div key={n} className={`${ui.note} ${ui.warn}`}>! {n}</div>)}
      {report.infos.map((n) => <div key={n} className={`${ui.note} ${ui.info}`}>{n}</div>)}
      {plain.length > 0 && <div className={s.grid}>{plain.map((it, i) => <Item key={it.title + i} it={it} />)}</div>}
      {groups.length > 0 && (
        <section className={s.groupBox}>
          <label className={ui.row}><b>列ごとの詳細</b>
            <select className={ui.input} style={{ width: 'auto' }} value={cur} onChange={(e) => setG(e.target.value)}>{groups.map((x) => <option key={x}>{x}</option>)}</select>
          </label>
          <div className={s.grid}>{grouped.map((it, i) => <Item key={it.title + i} it={it} />)}</div>
        </section>
      )}
      {tables.map((it, i) => <Table key={it.title + i} it={it} />)}
    </div>
  )
}
