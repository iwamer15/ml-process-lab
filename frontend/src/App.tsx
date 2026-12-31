/**
 * 画面の外枠: 上の帯（ページの切り替え・レシピ・実行）、実行の状態とログ、お知らせ。
 *
 * 画面の中身はページごとのファイルに分けている。
 *   pages/PipelinePage.tsx … パイプライン（主: 図 / 補助: 選んだ処理の設定と結果）
 *   pages/LibraryPage.tsx  … 手法ライブラリ（解説・新しい手法のひな形）
 * 状態は usePipeline.ts（組み立て）と useRun.ts（実行・リアルタイム受信）に分けている。
 */
import { useEffect, useRef, useState } from 'react'
import { api, errMsg } from './api'
import { SaveRecipeDialog } from './components/SaveRecipeDialog'
import { Toast } from './components/Toast'
import { RUN_STATUS, type DetailTab } from './constants'
import { LibraryPage } from './pages/LibraryPage'
import { PipelinePage } from './pages/PipelinePage'
import type { StepConfig } from './types'
import { ancestorsOf, stepSignature, usePipeline } from './usePipeline'
import { useRun } from './useRun'
import s from './App.module.css'
import ui from './ui.module.css'

type Page = 'pipe' | 'lib'

export default function App() {
  const pipe = usePipeline()
  const { run, liveFields, start } = useRun()
  const [page, setPage] = useState<Page>('pipe')
  const [selected, setSelected] = useState<string | null>(null)
  const [tab, setTab] = useState<DetailTab>('params')
  const [recipes, setRecipes] = useState<{ name: string; steps: StepConfig[] }[]>([])
  const [runSigs, setRunSigs] = useState<Record<string, string>>({})
  const [logOpen, setLogOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [starting, setStarting] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  // undoOf: 「元に戻す」で戻す対象の構成。そのあと別の変更をしたら、違うものを戻さないようボタンを消す
  const [toast, setToast] = useState<{ id: number; message: string; undoOf?: StepConfig[] } | null>(null)
  const { catalog, steps, defs, error, setError } = pipe
  const running = run?.status === 'running'
  const notify = (message: string, undo = false) => setToast({ id: Date.now(), message, undoOf: undo ? pipe.current() : undefined })

  useEffect(() => { api.recipes().then(setRecipes).catch(() => {}) }, [])
  // 最初だけ、先頭のステップ（データ読込）を選んでおく
  const first = useRef(true)
  useEffect(() => { if (first.current && steps.length) { first.current = false; setSelected(steps[0].uid) } }, [steps])

  // 実行が終わったら、失敗したステップ（無ければ書き出し、それも無ければ最後）の結果を開く
  const [prevStatus, setPrevStatus] = useState<string | null>(null)
  useEffect(() => {
    if (prevStatus === 'running' && run && run.status !== 'running') {
      const target = run.steps.find((x) => x.status === 'error')
        ?? [...run.steps].reverse().find((x) => x.status === 'done' && x.category === 'export')
        ?? run.steps.filter((x) => x.status === 'done').at(-1)
      if (target) { setSelected(target.uid); setTab('result') }
      setCancelling(false)
    }
    setPrevStatus(run?.status ?? null)
  }, [run?.status])

  /** 実行する。upTo を渡すと、そのステップとその上流だけ（下流やほかの枝を待たずに途中の結果を見る） */
  async function doRun(upTo?: string) {
    setError(null); setStarting(true)
    const target = upTo ? ancestorsOf(steps, upTo) : steps
    try {
      await start(target)
      setRunSigs(Object.fromEntries(target.map((x) => [x.uid, stepSignature(x)])))
      setTab('result')
    } catch (e) { setError(`実行を始められませんでした: ${errMsg(e)}`) }
    setStarting(false)
  }

  async function cancel() {
    if (!run) return
    setCancelling(true)
    try { await api.cancel(run.id) } catch (e) { setCancelling(false); setError(`中断できませんでした: ${errMsg(e)}`) }
  }

  function openRecipe(v: string) {
    const r = recipes.find((x) => 'r:' + x.name === v)
    if (v === 'default') pipe.applyDefaultRecipe()
    else if (r) pipe.setSteps(r.steps)
    else return
    setSelected(pipe.current()[0]?.uid ?? null); setTab('params')
    notify(`「${r?.name ?? '既定のレシピ'}」を開きました`, true)
  }

  if (!catalog) return <div className={s.boot} role={error ? 'alert' : 'status'}>{error ?? '起動しています…（初回は 10 秒ほどかかります）'}</div>

  const total = run?.steps.filter((x) => x.status !== 'skipped').length ?? 0
  const done = run?.steps.filter((x) => x.status === 'done').length ?? 0
  const progress = run ? run.steps.reduce((a, x) => a + (x.status === 'done' ? 1 : x.status === 'running' ? x.progress : 0), 0) / (total || 1) : 0
  const failed = run?.steps.find((x) => x.status === 'error')
  const now = run?.steps.find((x) => x.status === 'running')
  const rs = run && RUN_STATUS[run.status]
  const nameOf = (uid: string) => defs.get(run?.steps.find((x) => x.uid === uid)?.key ?? '')?.name ?? uid

  return (
    <div className={s.app}>
      <header className={s.header}>
        <h1 className={s.brand} title="前処理・特徴量のラボ（学習用データの作成）">ML Process Lab</h1>
        <nav className={s.pages} aria-label="ページ">
          <button aria-current={page === 'pipe' ? 'page' : undefined} onClick={() => setPage('pipe')}>パイプライン</button>
          <button aria-current={page === 'lib' ? 'page' : undefined} onClick={() => setPage('lib')}>
            手法ライブラリ{catalog.errors.length > 0 && <> <span className={`${ui.badge} ${ui.err}`}>× {catalog.errors.length}</span></>}
          </button>
        </nav>
        <div className={s.actions}>
          {page === 'pipe' && <>
            <select className={`${ui.input} ${s.recipe}`} aria-label="レシピを開く" value="" disabled={running} onChange={(e) => openRecipe(e.target.value)}>
              <option value="">レシピを開く…</option>
              <option value="default">既定のレシピ</option>
              {recipes.map((r) => <option key={r.name} value={'r:' + r.name}>{r.name}</option>)}
            </select>
            <button className={ui.btn} disabled={!steps.length} onClick={() => setSaving(true)}>レシピを保存</button>
          </>}
          {running
            ? <button className={`${ui.btn} ${ui.danger}`} disabled={cancelling} onClick={cancel}>{cancelling ? '中断しています…' : '■ 中断する'}</button>
            : <button className={`${ui.btn} ${ui.primary}`} disabled={!steps.length || starting} title={steps.length ? '図の処理をすべて実行' : '処理がないので実行できません'} onClick={() => doRun()}>▶ 実行する</button>}
        </div>
      </header>

      {error && <div className={`${ui.note} ${ui.err} ${s.banner}`} role="alert"><span>× {error}</span><button className={`${ui.btn} ${ui.sm}`} onClick={() => setError(null)}>閉じる</button></div>}
      {run && rs && (
        <div className={s.runBar}>
          <span className={`${ui.badge} ${rs.tone ? ui[rs.tone] : ''}`} role="status">{rs.mark} {rs.label}</span>
          <span className={`${ui.bar} ${s.prog}`}><i style={{ width: `${progress * 100}%` }} /></span>
          <span>{done}/{total}</span>
          <span className={s.runMsg}>{now ? `${nameOf(now.uid)} ${now.message}` : failed ? `${nameOf(failed.uid)}: ${failed.error ?? ''}` : run.error?.split('\n')[0] ?? (run.status === 'done' ? `${run.elapsed.toFixed(1)} 秒で終わりました` : '')}</span>
          <button className={`${ui.btn} ${ui.sm} ${ui.quiet}`} aria-expanded={logOpen} onClick={() => setLogOpen((v) => !v)}>{logOpen ? 'ログを閉じる' : `ログ（${run.logs.length}）`}</button>
        </div>
      )}
      {run && logOpen && (
        <div className={s.logBody}>
          {run.logs.slice(-200).map((l, i) => (
            <div key={i}><time>{new Date(l.t * 1000).toLocaleTimeString()}</time> {l.uid && <b>{nameOf(l.uid)}</b>} {l.message}</div>
          ))}
        </div>
      )}

      {page === 'lib' && (
        <LibraryPage cat={catalog} onReload={async () => { if (await pipe.loadCatalog(true)) notify('手法を読み直しました') }} running={running}
          onAdd={(key) => { const uid = pipe.add(key, { parent: selected }); if (uid) { setSelected(uid); setTab('params'); setPage('pipe'); notify(`「${defs.get(key)?.name}」を追加しました`, true) } }} />
      )}
      {page === 'pipe' && (
        <PipelinePage pipe={pipe} run={run} liveFields={liveFields} runSigs={runSigs} notify={notify} starting={starting}
          selected={selected} setSelected={setSelected} tab={tab} setTab={setTab} onRunUpTo={(uid) => doRun(uid)} />
      )}

      {saving && <SaveRecipeDialog names={recipes.map((r) => r.name)} onClose={() => setSaving(false)}
        onSave={async (name) => { await api.saveRecipe(name, steps); notify(`「${name}」を保存しました`); api.recipes().then(setRecipes).catch(() => {}) }} />}
      {toast && <Toast id={toast.id} message={toast.message} onClose={() => setToast(null)}
        onUndo={toast.undoOf === steps && !running ? () => { pipe.undo(); setToast(null) } : undefined} />}
    </div>
  )
}
