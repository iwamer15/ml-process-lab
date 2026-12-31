/**
 * パイプラインの図（画面の中心）。React Flow（@xyflow/react）の自由なキャンバスに、処理（ノード）を線でつないで組み立てる。
 *
 * 操作:
 *   - ノードはドラッグで好きな位置へ。ホイールで拡大縮小、空いた所をドラッグで画面の移動、Shift＋ドラッグで範囲選択
 *   - 線をつなぐ: ノードの右の点（出力）→ 別のノードの左の点（入力）。入力は 1 本だけ（つなぎ直すと置き換わる）
 *   - 枝分かれ: 1 つのノードの出力から複数のノードへ線を引く。枝ごとに実行され、評価を「枝の比較」で並べられる
 *   - 追加: 上の「処理を追加」／右の点を空いた所まで引いて離す／空いた所をダブルクリック／ノードの「＋」／線の上の「＋」（途中に差し込む）
 *   - 外す: 選んで Delete（ノードを抜くと、下流は上流へつなぎ直す）。線は選んで Delete か、線の上の「×」
 *   - キーボード: Tab でノードへ移り、Enter で設定を開く。つなぎ替え・複製・外すは、設定の「つながりと操作」でもできる
 * 実行の順番は線のつながりで決まる（左右の位置は関係ない）。つながりの注意（分割より前の標準化など）はノードの ⚠ に出る。
 */
import {
  Background, BaseEdge, Controls, EdgeLabelRenderer, Handle, MiniMap, Position, ReactFlow, ReactFlowProvider,
  applyEdgeChanges, applyNodeChanges, getSmoothStepPath, useReactFlow,
  type Connection, type Edge, type EdgeChange, type EdgeProps, type FinalConnectionState, type Node, type NodeChange, type NodeProps,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { STATUS } from '../../constants'
import type { Catalog, PluginDef, StepConfig, StepState, StepWarning } from '../../types'
import { descendantsOf, treeOrder } from '../../usePipeline'
import ui from '../../ui.module.css'
import s from './PipelineCanvas.module.css'

/** 70,000 → 7.0万 のように短く */
export function shortCount(n: number): string {
  if (n >= 1e8) return `${(n / 1e8).toFixed(1)}億`
  if (n >= 1e4) return `${(n / 1e4).toFixed(n >= 1e5 ? 0 : 1)}万`
  return n.toLocaleString()
}

/** 追加するときの置き方（usePipeline の add と同じ） */
export interface AddOpt { parent?: string | null; before?: string; x?: number; y?: number }

interface Props {
  catalog: Catalog
  defs: Map<string, PluginDef>
  steps: StepConfig[]
  state: Map<string, StepState>             // 実行の状態（未実行なら空）
  warnings: Record<string, StepWarning[]>   // つながりの点検
  dirty: Set<string>                        // 前回の実行から設定・つながりが変わったステップ
  selected: string | null
  running: boolean
  onSelect: (uid: string) => void
  onPaneClick: () => void                   // 空いた所を押した（設定パネルを閉じる）
  onAdd: (key: string, opt: AddOpt) => string | null
  onConnect: (source: string, target: string) => boolean
  onDisconnect: (target: string) => void
  onPositions: (pos: Record<string, { x: number; y: number }>) => void
  onRemove: (uids: string[]) => void
  onDuplicate: (uid: string) => string | null
  onArrange: () => void
  onCompare: () => void                     // 枝の比較を開く
  onUndo: () => void
  onRedo: () => void
  canUndo: boolean
  canRedo: boolean
}

// ノード・線の中のボタンから呼ぶ操作（data に関数を入れないよう Context で渡す）
interface CanvasApi {
  running: boolean
  openMenu: (screen: { x: number; y: number }, opt: AddOpt) => void
  onRemove: (uids: string[]) => void
  onDuplicate: (uid: string) => void
  onDisconnect: (target: string) => void
}
const Api = createContext<CanvasApi>(null!)

type StepNodeData = {
  st: StepConfig; def?: PluginDef; catLabel: string; rs?: StepState; warns: StepWarning[]; dirty: boolean; no: number
}
type StepNode = Node<StepNodeData, 'step'>
type StepEdge = Edge<Record<string, never>, 'step'>

/** 開いた設定の区画へフォーカスを移す（残りの処理を Tab で通り抜けなくてよいように） */
const focusTab = () => setTimeout(() => document.querySelector<HTMLElement>('aside [role=tab][aria-selected=true]')?.focus(), 60)

// 上はノードの操作、下は拡大・縮小のボタンが重ならない分を空ける
const FIT = { padding: { top: '44px', bottom: '52px', left: '16px', right: '16px' }, maxZoom: 1, minZoom: 0.6 } as const
const ARIA = {
  'controls.ariaLabel': '図の表示', 'controls.zoomIn.ariaLabel': '拡大', 'controls.zoomOut.ariaLabel': '縮小', 'controls.fitView.ariaLabel': '全体を表示',
  'minimap.ariaLabel': '全体の縮図', 'node.a11yDescription.default': 'Enter で設定を開く。Delete で外す', 'node.a11yDescription.keyboardDisabled': 'Enter で設定を開く',
  'edge.a11yDescription.default': 'Delete で線を外す',
}
const nodeTypes = { step: StepNodeView }
const edgeTypes = { step: StepEdgeView }

export function PipelineCanvas(p: Props) {
  return <ReactFlowProvider><Canvas {...p} /></ReactFlowProvider>
}

function Canvas(p: Props) {
  const rf = useReactFlow()
  const [menu, setMenu] = useState<{ screen: { x: number; y: number }; opt: AddOpt } | null>(null)

  // ── ステップ → ノード・線 ──
  const built = useMemo<StepNode[]>(() => {
    const no = new Map(treeOrder(p.steps).map((x, i) => [x.uid, i + 1]))
    return p.steps.map((st) => {
      const def = p.defs.get(st.key)
      return {
        id: st.uid, type: 'step', position: { x: st.x ?? 0, y: st.y ?? 0 },
        draggable: true, deletable: !p.running,
        data: {
          st, def, catLabel: p.catalog.categories.find((c) => c.key === def?.category)?.label ?? '？',
          rs: p.state.get(st.uid), warns: p.warnings[st.uid] ?? [], dirty: p.dirty.has(st.uid), no: no.get(st.uid) ?? 0,
        },
      }
    })
  }, [p.steps, p.defs, p.catalog, p.state, p.warnings, p.dirty, p.running])

  const builtEdges = useMemo<StepEdge[]>(() => {
    const ids = new Set(p.steps.map((x) => x.uid))
    return p.steps.filter((x) => x.parent && ids.has(x.parent)).map((x) => ({
      id: `e-${x.uid}`, source: x.parent!, target: x.uid, type: 'step' as const, deletable: !p.running,
      animated: p.state.get(x.uid)?.status === 'running',
      className: x.enabled ? '' : s.edgeOff,
    }))
  }, [p.steps, p.state, p.running])

  // React Flow は大きさの測定・選択・ドラッグ中の位置をノードに書き戻すので、手元の状態として持ち、
  // ステップが変わったら作り直す（測定値・選択・ドラッグ中の位置は引き継ぐ）
  const [nodes, setNodes] = useState<StepNode[]>([])
  const [edges, setEdges] = useState<StepEdge[]>([])
  useEffect(() => setNodes((prev) => {
    const pm = new Map(prev.map((n) => [n.id, n]))
    return built.map((n) => {
      const o = pm.get(n.id)
      return o ? { ...n, measured: o.measured, selected: o.selected, dragging: o.dragging, position: o.dragging ? o.position : n.position }
        : n   // 新しいノードの選択は下の「外から選ばれたとき」でそろえる
    })
  }), [built])  // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setEdges((prev) => {
    const sel = new Set(prev.filter((e) => e.selected).map((e) => e.id))
    return builtEdges.map((e) => ({ ...e, selected: sel.has(e.id) }))
  }), [builtEdges])
  // 外から選ばれたとき（追加・複製・実行後に評価を開くなど）は、そのノードだけを選んだ状態にする。
  // ノードを押したとき（Shift で複数選択を含む）は React Flow が選択をそろえるので触らない
  const clicked = useRef<string | null>(null)
  useEffect(() => {
    if (!p.selected) return
    if (clicked.current === p.selected) { clicked.current = null; return }
    setNodes((ns) => ns.map((n) => (n.selected === (n.id === p.selected) ? n : { ...n, selected: n.id === p.selected })))
  }, [p.selected, nodes.length])  // eslint-disable-line react-hooks/exhaustive-deps

  const onNodesChange = useCallback((ch: NodeChange<StepNode>[]) =>
    setNodes((ns) => applyNodeChanges(ch.filter((c) => c.type !== 'remove'), ns)), [])
  const onEdgesChange = useCallback((ch: EdgeChange<StepEdge>[]) =>
    setEdges((es) => applyEdgeChanges(ch.filter((c) => c.type !== 'remove'), es)), [])

  // ── 操作 ──
  const openMenu = useCallback((screen: { x: number; y: number }, opt: AddOpt) => setMenu({ screen, opt }), [])
  const toFlow = (x: number, y: number) => rf.screenToFlowPosition({ x, y })

  const isValidConnection = useCallback((c: Connection | Edge) => {
    if (!c.source || !c.target || c.source === c.target) return false
    const t = p.steps.find((x) => x.uid === c.target)
    return !!t && !t.key.startsWith('load/') && !descendantsOf(p.steps, c.target).has(c.source)   // 輪にならない
  }, [p.steps])

  // 右の点（出力）を空いた所で離したら、そこに追加するメニューを出す
  const onConnectEnd = useCallback((e: MouseEvent | TouchEvent, cs: FinalConnectionState) => {
    if (cs.isValid || !cs.fromNode || cs.fromHandle?.type !== 'source' || p.running) return
    const pt = 'changedTouches' in e ? e.changedTouches[0] : e
    const f = toFlow(pt.clientX, pt.clientY)
    openMenu({ x: pt.clientX, y: pt.clientY }, { parent: cs.fromNode.id, x: f.x, y: f.y - 30 })
  }, [p.running, openMenu])  // eslint-disable-line react-hooks/exhaustive-deps

  const api = useMemo<CanvasApi>(() => ({
    running: p.running, openMenu, onRemove: p.onRemove, onDisconnect: p.onDisconnect,
    onDuplicate: (uid) => { const n = p.onDuplicate(uid); if (n) p.onSelect(n) },
  }), [p.running, openMenu, p.onRemove, p.onDisconnect, p.onDuplicate, p.onSelect])

  // Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y（入力欄で文字を打っているときはブラウザの取り消しに任せる）
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (p.running || !(e.ctrlKey || e.metaKey) || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.isContentEditable) return
      const k = e.key.toLowerCase()
      if (k === 'z' && !e.shiftKey) { e.preventDefault(); p.onUndo() }
      else if ((k === 'z' && e.shiftKey) || k === 'y') { e.preventDefault(); p.onRedo() }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [p.running, p.onUndo, p.onRedo])  // eslint-disable-line react-hooks/exhaustive-deps

  const fit = () => setTimeout(() => { moved.current = false; rf.fitView(FIT) }, 30)
  // 図の大きさが変わったら（設定の区画の開閉など）、全体が見えるように合わせ直す。
  // 自分で動かしたあとは勝手に動かさず、選んでいるノードが隠れたときだけ、見える所へ寄せる
  const box = useRef<HTMLDivElement>(null)
  const moved = useRef(false)
  const selRef = useRef(p.selected); selRef.current = p.selected
  const reveal = useCallback(() => {
    const n = rf.getNodes().find((x) => x.id === selRef.current), r = box.current?.getBoundingClientRect()
    const a = n && rf.flowToScreenPosition(n.position), z = rf.getZoom()
    const hidden = !!a && !!r && (a.x < r.left || a.y < r.top || a.x + 184 * z > r.right || a.y + 110 * z > r.bottom)
    if (!moved.current) rf.fitView(FIT)
    else if (n && hidden) rf.setCenter(n.position.x + 92, n.position.y + 60, { zoom: z })
  }, [rf])
  // 追加・複製した処理や、実行後に開く処理が画面の外にあるときも見せる
  useEffect(() => { const t = setTimeout(reveal, 150); return () => clearTimeout(t) }, [p.selected, reveal])
  useEffect(() => {
    let t = 0
    const ro = new ResizeObserver(() => { clearTimeout(t); t = window.setTimeout(reveal, 80) })
    if (box.current) ro.observe(box.current)
    return () => { clearTimeout(t); ro.disconnect() }
  }, [reveal])
  // 別のレシピを開いたとき（前のノードが 1 つも残らないとき）は、全体を見せる
  const ids = useRef<Set<string>>(new Set())
  useEffect(() => {
    if (p.steps.length && !p.steps.some((x) => ids.current.has(x.uid))) fit()
    ids.current = new Set(p.steps.map((x) => x.uid))
  }, [p.steps])  // eslint-disable-line react-hooks/exhaustive-deps
  const selName = p.steps.find((x) => x.uid === p.selected)
  const menuTitle = (o: AddOpt) => {
    const name = (uid: string) => p.defs.get(p.steps.find((x) => x.uid === uid)?.key ?? '')?.name ?? ''
    return o.before ? `「${name(o.before)}」の前に入れる` : o.parent ? `「${name(o.parent)}」の後ろに追加` : 'つながずに追加（線はあとで引く）'
  }

  return (
    <Api.Provider value={api}>
      <div className={s.wrap}>
        <div className={s.toolbar}>
          <button className={ui.btn} disabled={p.running} title={p.running ? '実行中は変えられません' : selName ? '選んでいる処理の後ろに追加' : '処理を追加'}
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect()
              openMenu({ x: r.left, y: r.bottom + 4 }, { parent: p.selected })
            }}>＋ 処理を追加</button>
          <button className={`${ui.btn} ${ui.quiet} ${ui.icon}`} disabled={!p.canUndo || p.running} onClick={p.onUndo} aria-label="元に戻す" title="元に戻す（Ctrl+Z）">↶</button>
          <button className={`${ui.btn} ${ui.quiet} ${ui.icon}`} disabled={!p.canRedo || p.running} onClick={p.onRedo} aria-label="やり直す" title="やり直す（Ctrl+Shift+Z / Ctrl+Y）">↷</button>
          <button className={`${ui.btn} ${ui.quiet}`} disabled={p.running} onClick={() => { p.onArrange(); fit() }} title="つながりに沿って並べ直す（枝は下の段へ）">並べ直す</button>
          <button className={`${ui.btn} ${ui.quiet}`} onClick={p.onCompare} title="枝ごとに、最後の処理の結果（行数・列数・書き出し先など）を並べる">枝を比べる</button>
          <details className={s.help}>
            <summary>図の使い方</summary>
            <dl className={s.helpBody}>
              <dt>つなぐ</dt><dd>右の点から、別の処理の左の点へ引く</dd>
              <dt>枝を作る</dt><dd>1 つの処理の右の点から、2 本目の線を引く</dd>
              <dt>追加</dt><dd>右の点を空いた所まで引く、または空いた所をダブルクリック</dd>
              <dt>外す</dt><dd>選んで Delete。前後は自動でつながる</dd>
              <dt>戻す</dt><dd>Ctrl+Z（Mac は ⌘Z）</dd>
              <dt>動かす</dt><dd>空いた所をドラッグ。ホイールで拡大・縮小</dd>
              <dt>まとめて選ぶ</dt><dd>Shift を押しながらドラッグ</dd>
              <dt>キーボード</dt><dd>Tab で処理へ移り、Enter で設定へ、Esc で図へ戻る</dd>
            </dl>
          </details>
        </div>
      <div ref={box} className={s.canvas} onKeyDown={(e) => {
        // ノードにフォーカスがあるとき、Enter で設定を開く
        const id = (e.target as HTMLElement).classList.contains('react-flow__node') && (e.target as HTMLElement).dataset.id
        if (e.key === 'Enter' && id) { p.onSelect(id); focusTab() }
      }} onDoubleClick={(e) => {
        // 空いた所をダブルクリック → そこに追加（どこにもつながない。線は後から引く）
        if (p.running || !(e.target as HTMLElement).classList.contains('react-flow__pane')) return
        const f = toFlow(e.clientX, e.clientY)
        openMenu({ x: e.clientX, y: e.clientY }, { parent: null, x: f.x - 90, y: f.y - 30 })
      }}>
        {!p.steps.length && (
          <div className={s.empty}>
            <p>処理を線でつないで、学習用のデータを作る場所です。まず、データを読み込む処理を置きます。</p>
            <button className={ui.btn} onClick={() => { const k = p.catalog.plugins.find((x) => x.category === 'load'); const uid = k && p.onAdd(k.key, {}); if (uid) { p.onSelect(uid); fit() } }}>データ読込を追加</button>
          </div>
        )}
        <ReactFlow<StepNode, StepEdge> className={s.flow} ariaLabelConfig={ARIA}
          onMoveStart={(e) => { if (e) moved.current = true }}
          nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
          onNodesChange={onNodesChange} onEdgesChange={onEdgesChange}
          onNodeClick={(_, n) => { clicked.current = n.id; p.onSelect(n.id) }}
          onPaneClick={p.onPaneClick}
          onNodeDragStop={(_, _n, dragged) => p.onPositions(Object.fromEntries(dragged.map((n) => [n.id, n.position])))}
          onConnect={(c) => { if (c.source && c.target) p.onConnect(c.source, c.target) }}
          onConnectEnd={onConnectEnd} isValidConnection={isValidConnection}
          onDelete={({ nodes: dn, edges: de }) => {
            const gone = new Set(dn.map((n) => n.id))
            if (gone.size) p.onRemove([...gone])
            de.filter((e) => !gone.has(e.target) && !gone.has(e.source)).forEach((e) => p.onDisconnect(e.target))
          }}
          edgesFocusable={false}   // 線の切り替えは「つながりと操作」でもできる。Tab で 1 本ずつ止まらないようにする
          deleteKeyCode={p.running ? null : ['Delete', 'Backspace']}
          nodesConnectable={!p.running} zoomOnDoubleClick={false} snapToGrid snapGrid={[10, 10]}
          minZoom={0.15} maxZoom={1.8} fitView fitViewOptions={FIT}
          proOptions={{ hideAttribution: true }}>
          <Background gap={20} size={1.2} color="var(--line)" />
          <Controls showInteractive={false} position="bottom-left" orientation="horizontal" />
          {/* 全体が一目で見える数なら、図を隠すだけなので出さない */}
          {p.steps.length > 20 && <MiniMap pannable zoomable position="bottom-right" nodeColor={(n) => `var(--c-${(n as StepNode).data.def?.category ?? 'split'})`} />}
        </ReactFlow>
        {menu && (
          <InsertMenu catalog={p.catalog} pos={menu.screen} title={menuTitle(menu.opt)} onClose={() => setMenu(null)}
            onPick={(key) => { const opt = menu.opt; setMenu(null); const uid = p.onAdd(key, opt); if (uid) { p.onSelect(uid); focusTab() } }} />
        )}
      </div>
      </div>
    </Api.Provider>
  )
}

// ── ノード ─────────────────────────────────
function StepNodeView({ data, selected }: NodeProps<StepNode>) {
  const api = useContext(Api)
  const { st, def, rs, warns, catLabel, dirty, no } = data
  const isLoad = !!def && def.category === 'load'
  const level = warns.some((w) => w.level === 'error') ? 'error' : warns.length ? 'warn' : ''
  const status = !st.enabled ? 'skipped' : rs?.status ?? 'none'
  const v = rs?.views_out
  const sv = STATUS[status]
  const btnPos = (e: React.MouseEvent) => { const r = e.currentTarget.getBoundingClientRect(); return { x: r.right + 4, y: r.top } }
  return (
    <div className={`${s.node} ${selected ? s.sel : ''} ${!st.enabled ? s.off : ''} ${s['st_' + status] ?? ''}`}
      style={{ ['--cat' as string]: `var(--c-${def?.category ?? 'split'})` }} title={def?.summary}>
      {!isLoad && <Handle type="target" position={Position.Left} className={s.handle} />}
      <div className={s.nodeHead}>
        <span className={s.no}>{no}</span>
        <span className={s.cat}>{catLabel}</span>
        {level && <span className={`${ui.badge} ${level === 'error' ? ui.err : ui.warn} ${s.warn}`} title={warns.map((w) => w.message).join('\n')}>{level === 'error' ? '×' : '!'} 注意 {warns.length}</span>}
      </div>
      <div className={s.name}>{def?.name ?? `見つからない手法: ${st.key}`}</div>
      <div className={s.meta}>
        <span className={sv.tone ? s['m_' + sv.tone] : ''}>{sv.mark} {sv.label}{rs?.status === 'running' ? ` ${(rs.progress * 100).toFixed(0)}%` : ''}</span>
        {v && rs?.status === 'done' && <span title={`処理後: ${v.rows.toLocaleString()} 行・特徴量 ${v.cols.length} 列${v.target ? `・目的変数 ${v.target_name}` : ''}`}>{shortCount(v.rows)} 行 × {v.cols.length} 列</span>}
        {dirty && <span className={s.m_warn}>! 設定を変更</span>}
      </div>
      <div className={`${s.ops} nodrag nopan`} onClick={(e) => e.stopPropagation()}>
        <div className={s.opsIn}>
          <button tabIndex={-1} disabled={api.running} aria-label="後ろに処理を追加" title="後ろに処理を追加（すでに後ろがあれば枝分かれ）"
            onClick={(e) => api.openMenu(btnPos(e), { parent: st.uid })}>＋</button>
          {!isLoad && <button tabIndex={-1} disabled={api.running} aria-label="枝として複製" title="ここから後ろを複製して、別の枝にする（手法を変えて比べる用）" onClick={() => api.onDuplicate(st.uid)}>複製</button>}
          <button tabIndex={-1} className={s.del} disabled={api.running} aria-label="この処理を外す" title="この処理を外す（前後は自動でつながる）" onClick={() => api.onRemove([st.uid])}>×</button>
        </div>
      </div>
      <Handle type="source" position={Position.Right} className={s.handle} />
    </div>
  )
}

// ── 線（途中に差し込む「＋」・外す「×」） ─────────────
function StepEdgeView({ id, target, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, selected, markerEnd, style }: EdgeProps<StepEdge>) {
  const api = useContext(Api)
  const [path, lx, ly] = getSmoothStepPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition, borderRadius: 12 })
  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} style={style} interactionWidth={18} />
      <EdgeLabelRenderer>
        <div className={`${s.edgeLabel} ${selected ? s.edgeSel : ''} nodrag nopan`}
          style={{ transform: `translate(-50%, -50%) translate(${lx}px, ${ly}px)` }}>
          <button tabIndex={-1} disabled={api.running} aria-label="この線の途中に処理を入れる" title="この線の途中に処理を入れる"
            onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); api.openMenu({ x: r.left, y: r.bottom + 4 }, { before: target }) }}>＋</button>
          <button tabIndex={-1} className={s.edgeX} disabled={api.running} aria-label="この線を外す" title="この線を外す" onClick={() => api.onDisconnect(target)}>×</button>
        </div>
      </EdgeLabelRenderer>
    </>
  )
}

// ── 追加のメニュー（分類 → 手法） ─────────────────
function InsertMenu({ catalog, pos, title, onPick, onClose }: { catalog: Catalog; pos: { x: number; y: number }; title: string; onPick: (key: string) => void; onClose: () => void }) {
  const [q, setQ] = useState('')
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const close = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as globalThis.Node)) onClose() }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }   // 設定の区画まで閉じない
    const t = setTimeout(() => document.addEventListener('mousedown', close))
    document.addEventListener('keydown', esc)
    return () => { clearTimeout(t); document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc) }
  }, [onClose])
  const groups = useMemo(() => catalog.categories.map((c) => ({
    c, ps: catalog.plugins.filter((p) => p.category === c.key && (!q || (p.name + p.summary).toLowerCase().includes(q.toLowerCase()))),
  })).filter((g) => g.ps.length), [catalog, q])
  // 画面からはみ出さない位置に出す（図の枠で切れないよう、画面に固定）
  const left = Math.max(8, Math.min(pos.x, window.innerWidth - 408))
  const top = Math.max(8, Math.min(pos.y, window.innerHeight - 448))
  return (
    <div ref={ref} role="dialog" aria-labelledby="insert-title" className={s.menu} style={{ left, top }} onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
      <b id="insert-title">{title}</b>
      <input autoFocus className={ui.input} aria-label="手法を検索" placeholder="検索（例: 外れ値、相関、標準化）" value={q} onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') { const first = groups[0]?.ps[0]; if (first) onPick(first.key) } }} />
      <div className={s.menuBody}>
        {groups.map(({ c, ps }) => (
          <div key={c.key} style={{ ['--cat' as string]: `var(--c-${c.key})` }}>
            <div className={s.groupHead}>{c.label}<small>{c.desc}</small></div>
            {ps.map((p) => (
              <button key={p.key} className={s.item} onClick={() => onPick(p.key)} title={p.summary}>
                <b>{p.name}</b><span>{p.summary}</span>
              </button>
            ))}
          </div>
        ))}
        {!groups.length && <div className={ui.muted}>「{q}」に合う手法はありません。別の言葉で探すか、手法ライブラリで新しく作れます。</div>}
      </div>
    </div>
  )
}
