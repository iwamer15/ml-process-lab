/**
 * パイプライン画面: 上にパイプラインの図（処理のノードを左から右へつないだもの）、下に選んだ処理の詳細。
 * 図の並びがそのまま実行の順番。状態（ステップの構成・実行の状態）は App から受け取る。
 */
import { useEffect, useMemo, useState } from 'react'
import { api, errMsg } from '../api'
import { PipelineCanvas } from '../components/pipeline/PipelineCanvas'
import { StepDetail } from '../components/pipeline/StepDetail'
import type { DetailTab } from '../constants'
import type { RunSnapshot } from '../types'
import type { LiveField } from '../useRun'
import { stepSignature, type usePipeline } from '../usePipeline'
import s from '../App.module.css'

interface Props {
  pipe: ReturnType<typeof usePipeline>
  run: RunSnapshot | null
  liveFields: Record<string, LiveField>
  runSigs: Record<string, string>       // 実行したときの各ステップの設定（「変更あり」の判定用）
  selected: string | null
  setSelected: (uid: string | null) => void
  tab: DetailTab
  setTab: (t: DetailTab | ((t: DetailTab) => DetailTab)) => void
  onRunUpTo: (uid: string) => void      // 指定したステップまでを実行
}

export function PipelinePage({ pipe, run, liveFields, runSigs, selected, setSelected, tab, setTab, onRunUpTo }: Props) {
  const { catalog, defs, steps } = pipe
  const [datasets, setDatasets] = useState<{ path: string; samples: number }[]>([])
  const [targetCols, setTargetCols] = useState<string[]>([])
  const state = useMemo(() => new Map((run?.steps ?? []).map((x) => [x.uid, x])), [run])
  const running = run?.status === 'running'

  useEffect(() => { api.datasets().then((d) => setDatasets(d.datasets)).catch(() => {}) }, [])
  // 目的変数・列の候補（読込フォルダの最初の CSV の列）
  useEffect(() => {
    if (pipe.root) api.scan(pipe.root).then((r) => setTargetCols(r.columns)).catch(() => setTargetCols([]))
  }, [pipe.root])

  if (!catalog) return null
  const selCfg = steps.find((x) => x.uid === selected) ?? null
  const selDef = selCfg ? defs.get(selCfg.key) : undefined

  async function makeDemo(uid: string, samples: number, points: number) {
    try {
      const r = await api.demo(samples, points)
      pipe.setParam(uid, 'root', r.root)
      setDatasets((await api.datasets()).datasets)
    } catch (e) { pipe.setError(errMsg(e)) }
  }

  function select(uid: string) {
    setSelected(uid)
    // 結果があるステップは、設定タブではなく結果タブで開く
    if (state.get(uid)?.report || state.get(uid)?.status === 'running') setTab((t) => (t === 'params' ? 'result' : t))
  }

  return (
    <div className={s.pipeMain}>
      <PipelineCanvas catalog={catalog} defs={defs} steps={steps} state={state} warnings={pipe.warnings}
        dirty={(uid) => { const x = steps.find((y) => y.uid === uid); return !!run && !!x && runSigs[uid] !== undefined && runSigs[uid] !== stepSignature(x) }}
        selected={selected} running={running} onSelect={select}
        onInsert={(key, at) => { const uid = pipe.add(key, at); if (uid) { setSelected(uid); setTab('params') } }}
        onMove={pipe.moveTo} onToggle={pipe.setEnabled}
        onRemove={(uid) => { pipe.remove(uid); if (selected === uid) setSelected(null) }} />

      <main className={s.detail}>
        {!selCfg || !selDef ? (
          <div className={s.placeholder}>
            {selCfg ? `見つからない手法です（${selCfg.key}）。図のノードの × で外してください。` : '上の図の処理（ノード）を選ぶと、ここに設定と結果が出ます。ノードの間の「＋」で処理を差し込み、ドラッグで並べ替えられます。'}
          </div>
        ) : (
          <StepDetail cfg={selCfg} def={selDef} st={state.get(selCfg.uid)} tab={tab} setTab={setTab} runId={run?.id}
            running={running} catalog={catalog} liveField={liveFields[selCfg.uid]}
            onParam={(n, v) => pipe.setParam(selCfg.uid, n, v)} datasets={datasets} targetCols={targetCols}
            onDemo={(n, p) => makeDemo(selCfg.uid, n, p)} onRunUpTo={() => onRunUpTo(selCfg.uid)}
            warnings={pipe.warnings[selCfg.uid] ?? []} onChangeMethod={(key) => pipe.changeMethod(selCfg.uid, key)} />
        )}
      </main>
    </div>
  )
}
