/**
 * パイプラインの図（画面の中心）。処理（ノード）を左から右へ矢印でつないで表示する。
 *
 * - ノード = 1 つの処理（分類の色・手法名・状態・処理後の行数×列数・注意）
 * - ノードの間の「＋」で、その位置に処理を差し込む（分類 → 手法を選ぶメニュー）
 * - ノードをドラッグして、矢印の位置に落とすと並べ替え（読込は先頭から動かさない）
 * 並びがそのまま実行の順番になる。順番の注意（分割より前の標準化など）はノードの ⚠ に出る。
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { STATUS_LABEL } from '../../constants'
import type { Catalog, PluginDef, StepConfig, StepState, StepWarning } from '../../types'
import s from './PipelineCanvas.module.css'

/** 70,000 → 7.0万 のように短く */
export function shortCount(n: number): string {
  if (n >= 1e8) return `${(n / 1e8).toFixed(1)}億`
  if (n >= 1e4) return `${(n / 1e4).toFixed(n >= 1e5 ? 0 : 1)}万`
  return n.toLocaleString()
}

interface Props {
  catalog: Catalog
  defs: Map<string, PluginDef>
  steps: StepConfig[]
  state: Map<string, StepState>             // 実行の状態（未実行なら空）
  warnings: Record<string, StepWarning[]>   // 順番の点検
  dirty: (uid: string) => boolean           // 前回の実行から設定が変わったか
  selected: string | null
  running: boolean
  onSelect: (uid: string) => void
  onInsert: (key: string, at: number) => void
  onMove: (uid: string, to: number) => void
  onToggle: (uid: string, enabled: boolean) => void
  onRemove: (uid: string) => void
}

export function PipelineCanvas(p: Props) {
  const [menuAt, setMenuAt] = useState<number | null>(null)   // 「＋」メニューを開いている位置
  const [dragUid, setDragUid] = useState<string | null>(null)
  const [dropAt, setDropAt] = useState<number | null>(null)
  const loadFirst = p.steps.length > 0 && p.steps[0].key.startsWith('load/')

  return (
    <div className={s.canvas}>
      <div className={s.flow}>
        {p.steps.map((st, i) => (
          <div key={st.uid} className={s.item}>
            {/* 先頭（読込）の前には何も置けない */}
            {!(i === 0 && loadFirst) && (
              <Gap at={i} {...p} menuAt={menuAt} setMenuAt={setMenuAt} dragUid={dragUid} dropAt={dropAt} setDropAt={setDropAt}
                onDrop={() => { if (dragUid) p.onMove(dragUid, i); setDragUid(null); setDropAt(null) }} />
            )}
            <Node {...p} st={st} index={i} onDragStart={() => setDragUid(st.uid)} onDragEnd={() => { setDragUid(null); setDropAt(null) }} />
          </div>
        ))}
        <Gap at={p.steps.length} {...p} menuAt={menuAt} setMenuAt={setMenuAt} dragUid={dragUid} dropAt={dropAt} setDropAt={setDropAt} last
          onDrop={() => { if (dragUid) p.onMove(dragUid, p.steps.length); setDragUid(null); setDropAt(null) }} />
      </div>
    </div>
  )
}

// ── ノード ─────────────────────────────────
function Node({ st, index, defs, catalog, state, warnings, dirty, selected, running, onSelect, onToggle, onRemove, onDragStart, onDragEnd }:
  Props & { st: StepConfig; index: number; onDragStart: () => void; onDragEnd: () => void }) {
  const def = defs.get(st.key)
  const rs = state.get(st.uid)
  const cat = catalog.categories.find((c) => c.key === def?.category)
  const isLoad = !!def && def.category === 'load'
  const warns = warnings[st.uid] ?? []
  const level = warns.some((w) => w.level === 'error') ? 'error' : warns.length ? 'warn' : ''
  const status = !st.enabled ? 'skipped' : rs?.status ?? 'none'
  const v = rs?.views_out
  return (
    <div
      className={`${s.node} ${selected === st.uid ? s.sel : ''} ${!st.enabled ? s.off : ''} ${s['st_' + status] ?? ''}`}
      style={{ ['--cat' as string]: `var(--c-${def?.category ?? 'evaluate'})` }}
      draggable={!isLoad && !running} onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; onDragStart() }} onDragEnd={onDragEnd}
      onClick={() => onSelect(st.uid)} title={def?.summary}>
      <div className={s.nodeHead}>
        <span className={s.no}>{index + 1}</span>
        <span className={s.cat}>{cat?.label ?? '？'}</span>
        {level && <span className={`${s.warn} ${s['w_' + level]}`} title={warns.map((w) => w.message).join('\n')}>⚠ {warns.length}</span>}
      </div>
      <div className={s.name}>{def?.name ?? `見つからない手法: ${st.key}`}</div>
      <div className={s.meta}>
        <span className={s.dot} />
        <span>{st.enabled ? (rs ? STATUS_LABEL[rs.status] : '未実行') : 'OFF'}</span>
        {rs?.cached && rs.status === 'done' && <span className={s.cached}>キャッシュ</span>}
        {dirty(st.uid) && <span className={s.dirty}>変更あり</span>}
      </div>
      {v && rs?.status === 'done' && (
        <div className={s.shape} title={`処理後: ${v.rows.toLocaleString()} 行・特徴量 ${v.cols.length} 列${v.target ? `・目的変数 ${v.target_name}` : ''}`}>
          {shortCount(v.rows)} 行 × {v.cols.length} 列
        </div>
      )}
      {rs?.status === 'running' && <div className={s.prog}><i style={{ width: `${rs.progress * 100}%` }} /></div>}
      {!isLoad && (
        <div className={s.ops} onClick={(e) => e.stopPropagation()}>
          <label title="ON/OFF"><input type="checkbox" checked={st.enabled} disabled={running} onChange={(e) => onToggle(st.uid, e.target.checked)} /></label>
          <button disabled={running} onClick={() => onRemove(st.uid)} title="この処理を外す">×</button>
        </div>
      )}
    </div>
  )
}

// ── ノードの間（矢印・「＋」・ドラッグの落とし先） ─────────────
function Gap({ at, last, catalog, running, menuAt, setMenuAt, dragUid, dropAt, setDropAt, onDrop, onInsert }: Props & {
  at: number; last?: boolean; menuAt: number | null; setMenuAt: (n: number | null) => void
  dragUid: string | null; dropAt: number | null; setDropAt: (n: number | null) => void; onDrop: () => void
}) {
  const open = menuAt === at
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null)
  return (
    <div className={`${s.gap} ${last ? s.gapLast : ''} ${dragUid && dropAt === at ? s.dropHere : ''}`}
      onDragOver={(e) => { if (dragUid) { e.preventDefault(); setDropAt(at) } }}
      onDragLeave={() => setDropAt(null)} onDrop={(e) => { e.preventDefault(); onDrop() }}>
      {!last && <span className={s.arrow} aria-hidden>→</span>}
      <button className={`${s.plus} ${last ? s.plusLast : ''}`} disabled={running} title="ここに処理を差し込む"
        onClick={(e) => {
          e.stopPropagation()
          // 図はスクロールする枠の中なので、メニューは画面に固定して出す（枠で切れないように）
          const r = e.currentTarget.getBoundingClientRect()
          setPos({ x: Math.min(r.left, window.innerWidth - 392), y: Math.min(r.bottom + 4, window.innerHeight - 430) })
          setMenuAt(open ? null : at)
        }}>{last ? '＋ 処理を追加' : '＋'}</button>
      {open && pos && (
        <InsertMenu catalog={catalog} pos={pos} onClose={() => setMenuAt(null)}
          onPick={(key) => { setMenuAt(null); onInsert(key, at) }} />
      )}
    </div>
  )
}

// ── 「＋」で開くメニュー（分類 → 手法） ─────────────────
function InsertMenu({ catalog, pos, onPick, onClose }: { catalog: Catalog; pos: { x: number; y: number }; onPick: (key: string) => void; onClose: () => void }) {
  const [q, setQ] = useState('')
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const close = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onClose() }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    setTimeout(() => document.addEventListener('mousedown', close))
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc) }
  }, [onClose])
  const groups = useMemo(() => catalog.categories.filter((c) => c.key !== 'load').map((c) => ({
    c, ps: catalog.plugins.filter((p) => p.category === c.key && (!q || (p.name + p.summary).toLowerCase().includes(q.toLowerCase()))),
  })).filter((g) => g.ps.length), [catalog, q])
  return (
    <div ref={ref} className={s.menu} style={{ left: Math.max(8, pos.x), top: Math.max(8, pos.y) }} onClick={(e) => e.stopPropagation()}>
      <input autoFocus className={s.search} placeholder="手法を検索（例: 外れ値、相関、標準化）" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className={s.menuBody}>
        {groups.map(({ c, ps }) => (
          <div key={c.key} className={s.group} style={{ ['--cat' as string]: `var(--c-${c.key})` }}>
            <div className={s.groupHead}>{c.label}<small>{c.desc}</small></div>
            {ps.map((p) => (
              <button key={p.key} className={s.item2} onClick={() => onPick(p.key)} title={p.summary}>
                <b>{p.name}</b><span>{p.summary}</span>
              </button>
            ))}
          </div>
        ))}
        {!groups.length && <div className={s.empty}>見つかりません</div>}
      </div>
    </div>
  )
}
