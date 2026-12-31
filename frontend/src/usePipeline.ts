/**
 * パイプラインの「組み立て」状態を持つフック（実行の状態は useRun.ts）。
 *
 * パイプラインは「木」: 各ステップは parent（入力をもらうステップ）を持ち、読込が根になる。
 * 1 つのステップに複数の子をつなぐと枝分かれ（手法の組み合わせを並べて比べられる）。
 *
 * - 手法の一覧（catalog）の読み込み・読み直し（ファイルを編集して画面に戻ると自動で読み直す）
 * - ステップの追加（子として／線の途中に／つながずに）・接続・切断・削除・下流ごと複製・手法の切り替え・ON/OFF・設定
 * - 図の上の位置（x, y）と自動整列
 * - つながりの点検はサーバの /api/validate に任せ、結果を warnings に持つ
 * - ブラウザへの保存（次に開いたとき同じ構成で始まる）
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, errMsg } from './api'
import { NARROW, defaultDrawerWidth } from './constants'
import type { Catalog, StepConfig, StepWarning } from './types'

/** ブラウザに保存するキー。構成の形を変えたら番号を上げる（古い番号の保存は読み替える） */
const STORAGE_KEY = 'mlab.steps.v4'      // v4: 木（parent）と位置（x, y）
const OLD_KEYS = ['mlab.steps.v3']        // v3: 一本道の並び

/** 自動整列の間隔（図の座標。ノードの幅は 184） */
export const LAYOUT = { dx: 220, dy: 150, bandGap: 20 }

/** 1 段に並べる数。設定の区画を開いたままでも、図を縮めずに全体が見える数にする */
function layoutCols(): number {
  const w = window.innerWidth
  const canvas = w >= NARROW ? w - defaultDrawerWidth() : w
  return Math.max(2, Math.min(6, Math.floor((canvas + 12) / LAYOUT.dx)))
}

const OFFLINE = 'サーバに接続できません'
const isLoad = (key: string) => key.startsWith('load/')

export function newUid() { return 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5) }

/** 設定が前回の実行から変わったかを比べるための署名（つなぎ替えも「変更」） */
export const stepSignature = (x: StepConfig) => JSON.stringify([x.key, x.enabled, x.params, x.parent ?? null])

// ── 木をたどる道具 ─────────────────────────
export function childrenOf(steps: StepConfig[]): Map<string | null, StepConfig[]> {
  const ids = new Set(steps.map((s) => s.uid))
  const m = new Map<string | null, StepConfig[]>()
  for (const s of steps) {
    const p = s.parent && ids.has(s.parent) ? s.parent : null
    m.set(p, [...(m.get(p) ?? []), s])
  }
  return m
}

/** 根（読込）から深さ優先でたどった順。つながっていないステップは最後 */
export function treeOrder(steps: StepConfig[]): StepConfig[] {
  const ch = childrenOf(steps)
  const out: StepConfig[] = []
  const seen = new Set<string>()
  const walk = (s: StepConfig) => {
    if (seen.has(s.uid)) return
    seen.add(s.uid); out.push(s)
    for (const c of ch.get(s.uid) ?? []) walk(c)
  }
  for (const r of ch.get(null) ?? []) if (isLoad(r.key)) walk(r)
  for (const s of steps) if (!seen.has(s.uid)) walk(s)
  return out
}

/** uid とその上流（根まで）。「このステップまで実行」で送る範囲 */
export function ancestorsOf(steps: StepConfig[], uid: string): StepConfig[] {
  const by = new Map(steps.map((s) => [s.uid, s]))
  const out: StepConfig[] = []
  let cur = by.get(uid)
  while (cur && !out.includes(cur)) { out.unshift(cur); cur = cur.parent ? by.get(cur.parent) : undefined }
  return out
}

/** uid とその下流すべて */
export function descendantsOf(steps: StepConfig[], uid: string): Set<string> {
  const ch = childrenOf(steps)
  const out = new Set<string>()
  const walk = (u: string) => { if (out.has(u)) return; out.add(u); for (const c of ch.get(u) ?? []) walk(c.uid) }
  walk(uid)
  return out
}

/**
 * 自動整列。根から右へ深さごとに並べ、枝は下の段（レーン）に分ける。
 * 長い一本道が横に伸びすぎないよう、画面の幅に合う数で折り返す（折り返した帯の中でも枝のレーンはそろえる）。
 */
export function autoLayout(steps: StepConfig[]): StepConfig[] {
  const cols = layoutCols()
  const ch = childrenOf(steps)
  const depth = new Map<string, number>()
  const lane = new Map<string, number>()
  let lanes = 0
  const walk = (s: StepConfig, d: number, l: number) => {
    depth.set(s.uid, d); lane.set(s.uid, l)
    ;(ch.get(s.uid) ?? []).forEach((c, i) => walk(c, d + 1, i === 0 ? l : ++lanes))   // 最初の子は同じレーン（本線をまっすぐ）
  }
  for (const s of treeOrder(steps)) if (!depth.has(s.uid)) { walk(s, 0, depth.size ? ++lanes : 0) }
  const nLanes = lanes + 1
  const bandH = nLanes * LAYOUT.dy + LAYOUT.bandGap
  return steps.map((s) => {
    const d = depth.get(s.uid) ?? 0
    return { ...s, x: (d % cols) * LAYOUT.dx, y: Math.floor(d / cols) * bandH + (lane.get(s.uid) ?? 0) * LAYOUT.dy }
  })
}

/** このツールから外した分類（学習・評価）。前の版で保存した構成に残っていたら取り除く */
const REMOVED = ['model/', 'evaluate/']

/** 古い形（parent が無い＝並び順の一本道、位置が無い、外した分類のステップ）を今の形にそろえる */
export function migrate(steps: StepConfig[]): StepConfig[] {
  let out = steps
  if (!steps.some((s) => 'parent' in s)) {
    let prev: string | null = null
    out = steps.map((s) => { const r = { ...s, parent: isLoad(s.key) ? null : prev }; prev = s.uid; return r })
  }
  if (out.some((s) => REMOVED.some((r) => s.key.startsWith(r)))) {
    // 外したステップを抜き、その下流は上流へつなぎ直す
    const by = new Map(out.map((s) => [s.uid, s]))
    const gone = (s?: StepConfig) => !!s && REMOVED.some((r) => s.key.startsWith(r))
    const up = (p: string | null | undefined): string | null => { while (p && gone(by.get(p))) p = by.get(p)?.parent ?? null; return p ?? null }
    out = out.filter((s) => !gone(s)).map((s) => (s.parent && gone(by.get(s.parent)) ? { ...s, parent: up(s.parent) } : s))
  }
  if (out.some((s) => s.x === undefined || s.y === undefined)) out = autoLayout(out)
  return out
}

export function usePipeline() {
  const [catalog, setCatalog] = useState<Catalog | null>(null)
  const [steps, setStepsNow] = useState<StepConfig[]>([])
  const [error, setError] = useState<string | null>(null)

  // ── 元に戻す／やり直し: 構成を変える操作の前の状態を積む（設定値の入力は 1 文字ずつ積まないよう対象外） ──
  // 同じクリックで続けて呼ばれても（削除＋線の切断など）正しく積めるよう、今の構成は ref でも持つ
  const cur = useRef<StepConfig[]>([])
  const past = useRef<StepConfig[][]>([])
  const future = useRef<StepConfig[][]>([])
  const [, bump] = useState(0)   // 履歴の有無（ボタンの有効/無効）を画面に反映するため
  const show = useCallback((ss: StepConfig[]) => { cur.current = ss; setStepsNow(ss); bump((n) => n + 1) }, [])
  const setStepsRaw = useCallback((f: (ss: StepConfig[]) => StepConfig[]) => {
    const next = f(cur.current)
    if (next === cur.current) return
    past.current = [...past.current.slice(-49), cur.current]
    future.current = []
    show(next)
  }, [show])
  const undo = useCallback(() => {
    const prev = past.current.at(-1)
    if (!prev) return
    past.current = past.current.slice(0, -1)
    future.current = [cur.current, ...future.current].slice(0, 50)
    show(prev)
  }, [show])
  const redo = useCallback(() => {
    const next = future.current[0]
    if (!next) return
    future.current = future.current.slice(1)
    past.current = [...past.current, cur.current].slice(-50)
    show(next)
  }, [show])
  const setSteps = useCallback((ss: StepConfig[]) => setStepsRaw(() => migrate(ss)), [setStepsRaw])
  const current = useCallback(() => cur.current, [])   // 変更した直後の構成（画面に反映される前でも読める）

  const defs = useMemo(() => new Map((catalog?.plugins ?? []).map((p) => [p.key, p])), [catalog])

  const loadCatalog = useCallback(async (reload = false, retries = 0): Promise<Catalog | null> => {
    try {
      const c = reload ? await api.reload() : await api.catalog()
      setCatalog(c); setError((x) => (x?.startsWith(OFFLINE) ? null : x))   // 関係のない失敗の表示は消さない
      return c
    } catch (e) {
      // 起動直後はサーバの準備が終わっていないことがあるので、少し待って繰り返す
      if (retries > 0) { await new Promise((r) => setTimeout(r, 1500)); return loadCatalog(reload, retries - 1) }
      setError(`${OFFLINE}。start.bat で起動しているか確かめて、この画面を読み直してください。（${errMsg(e)}）`)
      return null
    }
  }, [])

  // 初回: 手法の一覧を読み、前回の構成（無ければ既定のレシピ）で始める
  useEffect(() => {
    loadCatalog(false, 20).then((c) => {
      if (!c) return
      let init = c.default_recipe
      try {
        for (const k of [STORAGE_KEY, ...OLD_KEYS]) {
          const saved = JSON.parse(localStorage.getItem(k) ?? 'null') as StepConfig[] | null
          if (saved?.length) { init = saved; break }
        }
      } catch { /* 保存なし・読めない環境 */ }
      show(migrate(init))
    })
    const onFocus = () => loadCatalog()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [loadCatalog, show])

  useEffect(() => {
    if (!steps.length) return
    const t = setTimeout(() => { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(steps)) } catch { /* 保存できない環境 */ } }, 400)
    return () => clearTimeout(t)
  }, [steps])

  // ── 編集 ──────────────────────────────
  const update = (uid: string, f: (x: StepConfig) => StepConfig) => setStepsRaw((ss) => ss.map((x) => (x.uid === uid ? f(x) : x)))

  const setParam = useCallback((uid: string, name: string, value: unknown) =>   // 履歴には積まない
    show(cur.current.map((x) => (x.uid === uid ? { ...x, params: { ...x.params, [name]: value } } : x))), [show])

  const setEnabled = useCallback((uid: string, enabled: boolean) => update(uid, (x) => ({ ...x, enabled })), [])

  /** 位置をまとめて変える（ドラッグを離したとき） */
  const setPositions = useCallback((pos: Record<string, { x: number; y: number }>) =>
    setStepsRaw((ss) => ss.map((x) => (pos[x.uid] ? { ...x, ...pos[x.uid] } : x))), [])

  /** 外す。下流は外したステップの入力元につなぎ直す（途中の 1 つを抜いても流れは切れない） */
  const remove = useCallback((uids: string[]) => setStepsRaw((ss) => {
    const gone = new Set(uids)
    const by = new Map(ss.map((s) => [s.uid, s]))
    const up = (p: string | null | undefined): string | null => {
      while (p && gone.has(p)) p = by.get(p)?.parent ?? null
      return p ?? null
    }
    return ss.filter((x) => !gone.has(x.uid)).map((x) => (x.parent && gone.has(x.parent) ? { ...x, parent: up(x.parent) } : x))
  }), [])

  const defaultsOf = (key: string) => Object.fromEntries((defs.get(key)?.params ?? []).map((p) => [p.name, p.default]))

  /**
   * 手法を追加して uid を返す。
   *   parent … 入力元（その子として右に置く。既に子がいれば下の段＝枝になる）
   *   before … 線の途中に差し込む（parent → 新しい → before）
   *   x, y   … 置く位置（指定が無ければ parent の右）
   */
  function add(key: string, opt: { parent?: string | null; before?: string; x?: number; y?: number } = {}): string | null {
    if (!defs.get(key)) return null
    const uid = newUid()
    setStepsRaw((ss) => {
      const by = new Map(ss.map((s) => [s.uid, s]))
      const before = opt.before ? by.get(opt.before) : undefined
      const parentUid = isLoad(key) ? null : before ? (before.parent ?? null) : (opt.parent ?? null)
      const par = parentUid ? by.get(parentUid) : undefined
      const siblings = ss.filter((s) => s.parent === parentUid && parentUid).length
      const x = opt.x ?? (before ? ((par?.x ?? 0) + (before.x ?? 0)) / 2 : par ? (par.x ?? 0) + LAYOUT.dx : Math.max(0, ...ss.map((s) => s.x ?? 0)) + LAYOUT.dx)
      const y = opt.y ?? (before ? ((par?.y ?? 0) + (before.y ?? 0)) / 2 + LAYOUT.dy * 0.6 : par ? (par.y ?? 0) + siblings * LAYOUT.dy : 0)
      const st: StepConfig = { uid, key, enabled: true, params: defaultsOf(key), parent: parentUid, x, y }
      const rest = before ? ss.map((s) => (s.uid === before.uid ? { ...s, parent: uid } : s)) : ss
      return [...rest, st]
    })
    return uid
  }

  /** source の出力を target の入力につなぐ（target の前のつながりは置き換わる）。輪になるつなぎ方は不可 */
  function connect(source: string, target: string): boolean {
    if (source === target || descendantsOf(cur.current, target).has(source)) return false
    const t = cur.current.find((s) => s.uid === target)
    if (!t || isLoad(t.key)) return false
    update(target, (x) => ({ ...x, parent: source }))
    return true
  }

  /** target の入力の線を外す */
  const disconnect = useCallback((target: string) => update(target, (x) => ({ ...x, parent: null })), [])

  /** uid から下流をまるごと複製して、同じ入力元からの別の枝にする（手法を変えて比べる用）。複製の先頭の uid を返す */
  function duplicateBranch(uid: string): string | null {
    const steps = cur.current
    const src = steps.find((s) => s.uid === uid)
    if (!src || isLoad(src.key)) return null
    const sub = descendantsOf(steps, uid)
    const ids = new Map([...sub].map((u) => [u, newUid()]))
    const ys = steps.filter((s) => sub.has(s.uid)).map((s) => s.y ?? 0)
    const shift = Math.max(...steps.map((s) => s.y ?? 0)) - Math.min(...ys) + LAYOUT.dy   // いちばん下の段のさらに下へ
    // 書き出しは名前（出力フォルダ）に番号を付けて、元の枝の書き出しを上書きしないようにする
    const used = new Set(steps.filter((s) => s.key.startsWith('export/')).map((s) => String(s.params.name ?? '')))
    const rename = (name: string) => { let i = 2; const base = name.replace(/_\d+$/, ''); while (used.has(`${base}_${i}`)) i++; used.add(`${base}_${i}`); return `${base}_${i}` }
    const copies = steps.filter((s) => sub.has(s.uid)).map((s) => ({
      ...s, uid: ids.get(s.uid)!, parent: s.uid === uid ? s.parent : ids.get(s.parent!)!, y: (s.y ?? 0) + shift,
      params: s.key.startsWith('export/') ? { ...structuredClone(s.params), name: rename(String(s.params.name ?? 'dataset')) } : structuredClone(s.params),
    }))
    setStepsRaw((ss) => [...ss, ...copies])
    return ids.get(uid)!
  }

  /** 同じ分類の別の手法に切り替える（設定は新しい手法の既定値に戻る） */
  function changeMethod(uid: string, key: string) {
    update(uid, (x) => ({ ...x, key, params: defaultsOf(key) }))
  }

  const arrange = useCallback(() => setStepsRaw((ss) => autoLayout(ss)), [])

  // ── つながりの点検（構成や設定が変わったら、少し待ってサーバに問い合わせる。位置だけの変更では問い合わせない） ──
  const [warnings, setWarnings] = useState<Record<string, StepWarning[]>>({})
  const structure = useMemo(() => JSON.stringify(steps.map(({ x: _x, y: _y, ...r }) => r)), [steps])
  useEffect(() => {
    if (!steps.length) return
    const t = setTimeout(() => { api.validate(steps).then(setWarnings).catch(() => {}) }, 300)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [structure, catalog])

  function applyDefaultRecipe() {
    if (catalog) setSteps(catalog.default_recipe.map((x) => ({ ...x, uid: newUid() })))   // parent が無いので並び順の一本道になる
  }

  /** 読込ステップのデータのフォルダ（画面のあちこちで使う。読込が複数あるときは最初のもの） */
  const root = String(steps.find((x) => isLoad(x.key))?.params.root ?? '')

  return { catalog, defs, steps, current, setSteps, error, setError, loadCatalog, root, warnings,
           setParam, setEnabled, setPositions, remove, add, connect, disconnect, duplicateBranch, changeMethod, arrange, applyDefaultRecipe,
           undo, redo, canUndo: past.current.length > 0, canRedo: future.current.length > 0 }
}
