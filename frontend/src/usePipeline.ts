/**
 * パイプラインの「組み立て」状態を持つフック（実行の状態は useRun.ts）。
 *
 * - 手法の一覧（catalog）の読み込み・読み直し（ファイルを編集して画面に戻ると自動で読み直す）
 * - ステップの挿入（好きな位置）・並べ替え（ドラッグ）・手法の切り替え・ON/OFF・削除・パラメータ変更
 *   並びは自由（読込だけは先頭）。順番の点検はサーバの /api/validate に任せ、結果を warnings に持つ
 * - ブラウザへの保存（次に開いたとき同じ構成で始まる）
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, errMsg } from './api'
import type { Catalog, StepConfig, StepWarning } from './types'

/** ブラウザに保存するキー。構成の形を変えたら番号を上げる（古い保存は読まれなくなる） */
const STORAGE_KEY = 'mlab.steps.v3'   // v3: 並びが自由になった

const isLoad = (key: string) => key.startsWith('load/')

export function newUid() { return 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5) }

/** 設定が前回の実行から変わったかを比べるための署名 */
export const stepSignature = (x: StepConfig) => JSON.stringify([x.key, x.enabled, x.params])

export function usePipeline() {
  const [catalog, setCatalog] = useState<Catalog | null>(null)
  const [steps, setSteps] = useState<StepConfig[]>([])
  const [error, setError] = useState<string | null>(null)

  const defs = useMemo(() => new Map((catalog?.plugins ?? []).map((p) => [p.key, p])), [catalog])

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

  const defaultsOf = (key: string) => Object.fromEntries((defs.get(key)?.params ?? []).map((p) => [p.name, p.default]))

  /** 手法を at 番目に差し込む（省略で末尾）。読込より前には入れない。追加したステップの uid を返す */
  function add(key: string, at?: number): string | null {
    if (!defs.get(key)) return null
    const st: StepConfig = { uid: newUid(), key, enabled: true, params: defaultsOf(key) }
    setSteps((ss) => {
      const pos = Math.max(at ?? ss.length, ss.length && isLoad(ss[0].key) ? 1 : 0)
      return [...ss.slice(0, pos), st, ...ss.slice(pos)]
    })
    return st.uid
  }

  /** ステップを to 番目に動かす（ドラッグで並べ替え）。読込は先頭から動かさない */
  function moveTo(uid: string, to: number) {
    setSteps((ss) => {
      const i = ss.findIndex((x) => x.uid === uid)
      if (i < 0 || isLoad(ss[i].key)) return ss
      const o = ss.filter((x) => x.uid !== uid)
      const pos = Math.max(Math.min(to > i ? to - 1 : to, o.length), o.length && isLoad(o[0].key) ? 1 : 0)
      return [...o.slice(0, pos), ss[i], ...o.slice(pos)]
    })
  }

  /** 同じ分類の別の手法に切り替える（設定は新しい手法の既定値に戻る） */
  function changeMethod(uid: string, key: string) {
    setSteps((ss) => ss.map((x) => (x.uid === uid ? { ...x, key, params: defaultsOf(key) } : x)))
  }

  // ── 順番の点検（並びや設定が変わったら、少し待ってサーバに問い合わせる） ──
  const [warnings, setWarnings] = useState<Record<string, StepWarning[]>>({})
  useEffect(() => {
    if (!steps.length) return
    const t = setTimeout(() => { api.validate(steps).then(setWarnings).catch(() => {}) }, 300)
    return () => clearTimeout(t)
  }, [steps, catalog])

  function applyDefaultRecipe() {
    if (catalog) setSteps(catalog.default_recipe.map((x) => ({ ...x, uid: newUid() })))
  }

  /** 読込ステップのデータのフォルダ（画面のあちこちで使う） */
  const root = String(steps.find((x) => x.key.startsWith('load/'))?.params.root ?? '')

  return { catalog, defs, steps, setSteps, error, setError, loadCatalog, root, warnings,
           setParam, setEnabled, remove, add, moveTo, changeMethod, applyDefaultRecipe }
}
