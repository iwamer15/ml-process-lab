/**
 * パイプラインの「組み立て」状態を持つフック（実行の状態は useRun.ts）。
 *
 * - 手法の一覧（catalog）の読み込み・読み直し（ファイルを編集して画面に戻ると自動で読み直す）
 * - ステップの追加・並べ替え・ON/OFF・削除・パラメータ変更
 * - ブラウザへの保存（次に開いたとき同じ構成で始まる）
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, errMsg } from './api'
import type { Catalog, StepConfig } from './types'

/** ブラウザに保存するキー。構成の形を変えたら番号を上げる（古い保存は読まれなくなる） */
const STORAGE_KEY = 'mlab.steps.v2'

export function newUid() { return 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5) }

/** 設定が前回の実行から変わったかを比べるための署名 */
export const stepSignature = (x: StepConfig) => JSON.stringify([x.key, x.enabled, x.params])

export function usePipeline() {
  const [catalog, setCatalog] = useState<Catalog | null>(null)
  const [steps, setSteps] = useState<StepConfig[]>([])
  const [error, setError] = useState<string | null>(null)

  const defs = useMemo(() => new Map((catalog?.plugins ?? []).map((p) => [p.key, p])), [catalog])
  const catIndex = useMemo(() => new Map((catalog?.categories ?? []).map((c, i) => [c.key, i])), [catalog])

  const loadCatalog = useCallback(async (reload = false, retries = 0): Promise<Catalog | null> => {
    try {
      const c = reload ? await api.reload() : await api.catalog()
      setCatalog(c); setError(null)
      return c
    } catch (e) {
      // 起動直後はサーバの準備が終わっていないことがあるので、少し待って繰り返す
      if (retries > 0) { await new Promise((r) => setTimeout(r, 1500)); return loadCatalog(reload, retries - 1) }
      setError(`サーバに接続できません: ${errMsg(e)}（start.bat で起動しているか確認してください）`)
      return null
    }
  }, [])

  // 初回: 手法の一覧を読み、前回の構成（無ければ既定のレシピ）で始める
  useEffect(() => {
    loadCatalog(false, 20).then((c) => {
      if (!c) return
      let init = c.default_recipe
      try {
        const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as StepConfig[] | null
        if (saved?.length) init = saved
      } catch { /* 保存なし・読めない環境 */ }
      setSteps(init)
    })
    const onFocus = () => loadCatalog()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [loadCatalog])

  useEffect(() => {
    if (!steps.length) return
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(steps)) } catch { /* 保存できない環境では何もしない */ }
  }, [steps])

  // ── 編集 ──────────────────────────────
  const setParam = useCallback((uid: string, name: string, value: unknown) =>
    setSteps((ss) => ss.map((x) => (x.uid === uid ? { ...x, params: { ...x.params, [name]: value } } : x))), [])

  const setEnabled = useCallback((uid: string, enabled: boolean) =>
    setSteps((ss) => ss.map((x) => (x.uid === uid ? { ...x, enabled } : x))), [])

  const remove = useCallback((uid: string) => setSteps((ss) => ss.filter((x) => x.uid !== uid)), [])

  /** 手法を追加する。分類の順番を守るため、同じ分類の最後に入れる。追加したステップの uid を返す */
  function add(key: string): string | null {
    const d = defs.get(key)
    if (!d) return null
    const st: StepConfig = { uid: newUid(), key, enabled: true, params: Object.fromEntries(d.params.map((p) => [p.name, p.default])) }
    setSteps((ss) => {
      const ci = catIndex.get(d.category) ?? 99
      const at = ss.findIndex((x) => (catIndex.get(defs.get(x.key)?.category ?? '') ?? 99) > ci)
      return at < 0 ? [...ss, st] : [...ss.slice(0, at), st, ...ss.slice(at)]
    })
    return st.uid
  }

  /** 同じ分類の中でだけ上下に動かす（分類をまたぐと処理の順番が壊れるため） */
  function move(uid: string, dir: -1 | 1) {
    setSteps((ss) => {
      const i = ss.findIndex((x) => x.uid === uid), j = i + dir
      if (j < 0 || j >= ss.length || defs.get(ss[i].key)?.category !== defs.get(ss[j].key)?.category) return ss
      const o = [...ss]; [o[i], o[j]] = [o[j], o[i]]; return o
    })
  }

  function applyDefaultRecipe() {
    if (catalog) setSteps(catalog.default_recipe.map((x) => ({ ...x, uid: newUid() })))
  }

  /** 読込ステップのデータのフォルダ（画面のあちこちで使う） */
  const root = String(steps.find((x) => x.key.startsWith('load/'))?.params.root ?? '')

  return { catalog, defs, steps, setSteps, error, setError, loadCatalog, root,
           setParam, setEnabled, remove, add, move, applyDefaultRecipe }
}
