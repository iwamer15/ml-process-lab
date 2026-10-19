/**
 * 画面の外枠: ヘッダー（ページ切り替え・レシピ・実行）、進捗バー、ログ。
 *
 * 画面の中身はページごとのファイルに分けている。
 *   pages/PipelinePage.tsx … パイプライン（流れ図＋ステップの詳細）
 *   pages/ModelsPage.tsx   … 保存したモデルと、新しい形状の予測
 *   pages/LibraryPage.tsx  … 手法ライブラリ（解説・新しい手法のひな形）
 * 状態は usePipeline.ts（組み立て）と useRun.ts（実行・リアルタイム受信）に分けている。
 */
import { useEffect, useState } from 'react'
import { api, errMsg } from './api'
import { RUN_STATUS_LABEL, type DetailTab } from './constants'
import { LibraryPage } from './pages/LibraryPage'
import { ModelsPage } from './pages/ModelsPage'
import { PipelinePage } from './pages/PipelinePage'
import type { StepConfig } from './types'
import { stepSignature, usePipeline } from './usePipeline'
import { useRun } from './useRun'
import s from './App.module.css'

type Page = 'pipe' | 'models' | 'lib'

export default function App() {
  const pipe = usePipeline()
  const { run, liveFields, start } = useRun()
  const [page, setPage] = useState<Page>('pipe')
  const [selected, setSelected] = useState<string | null>(null)
  const [tab, setTab] = useState<DetailTab>('params')
  const [recipes, setRecipes] = useState<{ name: string; steps: StepConfig[] }[]>([])
  const [runSigs, setRunSigs] = useState<Record<string, string>>({})
  const [logOpen, setLogOpen] = useState(false)
  const { catalog, steps, defs, error, setError } = pipe
  const running = run?.status === 'running'

  useEffect(() => { api.recipes().then(setRecipes).catch(() => {}) }, [])
  // 最初は先頭のステップ（データ読込）を開く
  useEffect(() => { if (!selected && steps.length) setSelected(steps[0].uid) }, [steps, selected])

  // 実行が終わったら、エラーのステップ（無ければ評価、それも無ければ最後）の結果を開く
  const [prevStatus, setPrevStatus] = useState<string | null>(null)
  useEffect(() => {
    if (prevStatus === 'running' && run && run.status !== 'running') {
      const target = run.steps.find((x) => x.status === 'error')
        ?? [...run.steps].reverse().find((x) => x.status === 'done' && x.category === 'evaluate')
        ?? run.steps.filter((x) => x.status === 'done').at(-1)
      if (target) { setSelected(target.uid); setTab('result') }
    }
    setPrevStatus(run?.status ?? null)
  }, [run?.status])

  /** 実行する。upTo を渡すと、そのステップまで（後ろの学習などを待たずに途中の結果を見る） */
  async function doRun(upTo?: string) {
    setError(null)
    const i = upTo ? steps.findIndex((x) => x.uid === upTo) : -1
    const target = i >= 0 ? steps.slice(0, i + 1) : steps   // 並びは分類の順なので、前から切れば手前のステップがそろう
    try {
      await start(target)
      setRunSigs(Object.fromEntries(target.map((x) => [x.uid, stepSignature(x)])))
      setTab('result')
    } catch (e) { setError(errMsg(e)) }
  }

  async function saveRecipe() {
    const name = window.prompt('レシピの名前（data/recipes/ に保存）')
    if (!name) return
    try { await api.saveRecipe(name, steps); setRecipes(await api.recipes()) } catch (e) { setError(errMsg(e)) }
  }

  if (!catalog) return <div className={s.boot}>{error ?? '読み込み中…'}</div>

  const total = run?.steps.filter((x) => x.status !== 'skipped').length ?? 0
  const progress = run ? run.steps.reduce((a, x) => a + (x.status === 'done' ? 1 : x.status === 'running' ? x.progress : 0), 0) / (total || 1) : 0

  return (
    <div className={s.app}>
      <header className={s.header}>
        <div className={s.brand}><span className={s.logo}>◆</span><div><b>ML Process Lab</b><small>機械学習プロセス・ラボ</small></div></div>
        <nav className={s.tabsTop}>
          <button className={page === 'pipe' ? s.on : ''} onClick={() => setPage('pipe')}>パイプライン</button>
          <button className={page === 'models' ? s.on : ''} onClick={() => setPage('models')}>モデル・予測</button>
          <button className={page === 'lib' ? s.on : ''} onClick={() => setPage('lib')}>
            手法ライブラリ（{catalog.plugins.length}）{catalog.errors.length > 0 && <em className={s.errBadge}>{catalog.errors.length}</em>}
          </button>
        </nav>
        <div className={s.actions}>
          <select className={s.select} value="" onChange={(e) => {
            const v = e.target.value
            if (v === '__default') pipe.applyDefaultRecipe()
            else { const r = recipes.find((x) => x.name === v); if (r) pipe.setSteps(r.steps) }
          }}>
            <option value="">レシピを開く…</option>
            <option value="__default">既定のレシピ</option>
            {recipes.map((r) => <option key={r.name}>{r.name}</option>)}
          </select>
          <button className={s.btn} onClick={saveRecipe}>レシピ保存</button>
          <button className={s.btn} title="plugins/ フォルダを読み直す" onClick={() => pipe.loadCatalog(true)}>プラグイン再読込</button>
          {running
            ? <button className={`${s.btn} ${s.danger}`} onClick={() => run && api.cancel(run.id)}>■ 中断</button>
            : <button className={`${s.btn} ${s.primary}`} onClick={() => doRun()}>▶ 実行</button>}
        </div>
      </header>

      {error && <div className={s.errorBanner}><span>{error}</span><button onClick={() => setError(null)}>閉じる</button></div>}
      {run && (
        <div className={s.runBar}>
          <div className={s.prog}><i style={{ width: `${progress * 100}%` }} className={run.status === 'error' ? s.progErr : ''} /></div>
          <span>{RUN_STATUS_LABEL[run.status]}・{run.steps.filter((x) => x.status === 'done').length}/{total} ステップ</span>
          {run.error && <span className={s.runErr}>{run.error.split('\n')[0]}</span>}
        </div>
      )}

      {page === 'models' && <ModelsPage root={pipe.root} />}
      {page === 'lib' && (
        <LibraryPage cat={catalog} onReload={() => pipe.loadCatalog(true)}
          onAdd={(key) => { const uid = pipe.add(key); if (uid) { setSelected(uid); setTab('params'); setPage('pipe') } }} />
      )}
      {page === 'pipe' && (
        <PipelinePage pipe={pipe} run={run} liveFields={liveFields} runSigs={runSigs}
          selected={selected} setSelected={setSelected} tab={tab} setTab={setTab} onRunUpTo={(uid) => doRun(uid)} />
      )}

      {run && (
        <footer className={`${s.log} ${logOpen ? s.logOpen : ''}`}>
          <button className={s.logHead} onClick={() => setLogOpen((v) => !v)}>
            {logOpen ? '▼' : '▲'} ログ（{run.logs.length}）<span>{run.logs.at(-1)?.message ?? ''}</span>
          </button>
          {logOpen && (
            <div className={s.logBody}>
              {run.logs.slice(-200).map((l, i) => (
                <div key={i}>
                  <time>{new Date(l.t * 1000).toLocaleTimeString()}</time>{' '}
                  {l.uid && <b>{defs.get(steps.find((x) => x.uid === l.uid)?.key ?? '')?.name ?? l.uid}</b>} {l.message}
                </div>
              ))}
            </div>
          )}
        </footer>
      )}
    </div>
  )
}
