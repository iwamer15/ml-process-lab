/**
 * 右側のステップ詳細。タブで 結果 / 3D / 解説 / 設定 / 比較 / コード を切り替える。
 * 「データ読込」は特別扱い:
 *   設定タブ … データセットの組み立て（STL の対応付け）とデモデータ作成
 *   3D タブ  … 実行しなくても、読み込む前のデータ（CSV の値＋STL）を確認できる
 */
import { useState } from 'react'
import { Item, ReportView } from '../Charts'
import { DatasetPanel } from '../DatasetPanel'
import { DatasetPreview3D } from '../DatasetPreview3D'
import { FieldPanel } from '../FieldPanel'
import { ComparePanel, Formula, ParamForm, PluginDoc, SourceView } from '../Parts'
import { DETAIL_TABS, STATUS_LABEL, type DetailTab } from '../../constants'
import type { Catalog, PluginDef, StepConfig, StepState } from '../../types'
import type { LiveField } from '../../useRun'
import { DemoBox } from './DemoBox'
import s from '../../App.module.css'

interface Props {
  cfg: StepConfig
  def: PluginDef
  st?: StepState
  tab: DetailTab
  setTab: (t: DetailTab) => void
  runId?: string
  running: boolean
  catalog: Catalog
  liveField?: LiveField                       // 学習中の予測（3D のリアルタイム表示）
  onParam: (name: string, value: unknown) => void
  datasets: { path: string; samples: number }[]
  targetCols: string[]                        // 目的変数の候補（読込フォルダの CSV の列）
  onDemo: (samples: number, points: number) => Promise<void>
}

export function StepDetail({ cfg, def, st, tab, setTab, runId, running, catalog, liveField, onParam, datasets, targetCols, onDemo }: Props) {
  const catLabel = catalog.categories.find((c) => c.key === def.category)
  const columns = st?.views_in?.cols ?? []
  const live = Object.values(st?.live ?? {})
  const firstGroup = st?.report?.items.find((i) => i.group)?.group
  // 比較の相手: 列ごとの変換どうし（標準化と正規化をまたいで比べられる）、それ以外は同じ分類
  const candidates = catalog.plugins.filter((p) => (def.kind === 'column' ? p.kind === 'column' : p.category === def.category) && p.category !== 'load')
  const canCompare = st?.status === 'done' && !!runId && def.category !== 'load' && def.category !== 'evaluate'
  const isLoad = def.category === 'load'
  const root = String(cfg.params.root ?? '')
  const [previewSample, setPreviewSample] = useState<string | null>(null)   // 3D で確認するサンプル（読込のみ）

  return (
    <>
      <div className={s.detailHead} style={{ ['--lane' as string]: `var(--c-${def.category})` }}>
        <div>
          <span className={s.catChip}>{catLabel?.label}</span>
          <h2>{def.name}</h2>
          <p className={s.summary}>{def.summary}</p>
        </div>
        {st && (
          <div className={`${s.badge} ${s['st_' + st.status] ?? ''}`}>
            {STATUS_LABEL[st.status]}{st.elapsed > 0 ? `・${st.elapsed.toFixed(1)} 秒` : ''}{st.status === 'running' ? ` ${(st.progress * 100).toFixed(0)}%` : ''}
          </div>
        )}
      </div>

      <nav className={s.tabs}>
        {DETAIL_TABS.map(([k, label]) => (
          <button key={k} className={tab === k ? s.on : ''} onClick={() => setTab(k)}
            disabled={(k === '3d' && !(isLoad ? root : st?.views_out && runId)) || (k === 'compare' && !canCompare)}>{label}</button>
        ))}
      </nav>

      <div className={s.tabBody}>
        {tab === 'result' && <>
          {st?.status === 'running' && (
            <div className={s.liveBox}><div className={s.prog}><i style={{ width: `${st.progress * 100}%` }} /></div><span>{st.message || '計算中…'}</span></div>
          )}
          {st?.status === 'error' && (
            <div className={s.errPanel}><b>エラー</b><div>{st.error}</div>{st.trace && <details><summary>詳細</summary><pre>{st.trace}</pre></details>}</div>
          )}
          {/* 学習曲線などの途中経過（実行中だけ。完了後は結果の中に同じ図が入る） */}
          {live.length > 0 && st?.status === 'running' && <div className={s.liveGrid}>{live.map((it) => <Item key={it.key} it={it} />)}</div>}
          {st?.report
            ? <ReportView report={st.report} />
            : !st ? <div className={s.placeholder}>▶ 実行すると、ここに結果（グラフ・表）が出ます</div>
              : st.status === 'skipped' && <div className={s.placeholder}>OFF になっています</div>}
          {liveField && st?.status === 'running' && runId && (
            <div className={s.sub}>
              <h3>学習中の予測（リアルタイム）</h3>
              <FieldPanel runId={runId} refId={cfg.uid} viewsIn={null} viewsOut={st.views_in} live={liveField} modifies={false} />
            </div>
          )}
        </>}

        {tab === '3d' && isLoad && <DatasetPreview3D root={root} sample={previewSample} onSample={setPreviewSample} />}
        {tab === '3d' && !isLoad && runId && st?.views_out && (
          <FieldPanel runId={runId} refId={cfg.uid} viewsIn={st.views_in} viewsOut={st.views_out} live={liveField}
            prefer={firstGroup} modifies={def.modifies && !isLoad} />
        )}

        {tab === 'doc' && <PluginDoc p={def} />}

        {tab === 'params' && <>
          <ParamForm specs={def.params} values={cfg.params} onChange={onParam} disabled={running}
            columns={columns} targetCols={targetCols} datasets={datasets} />
          {isLoad && <DatasetPanel root={root} disabled={running} onShow3D={(name) => { setPreviewSample(name); setTab('3d') }} />}
          {isLoad && <DemoBox onDemo={onDemo} disabled={running} />}
          {def.formula && <div className={s.sub}><h3>数式</h3><Formula tex={def.formula} /></div>}
        </>}

        {tab === 'compare' && canCompare && (
          <ComparePanel runId={runId!} uid={cfg.uid} current={def} currentReport={st?.report ?? null}
            candidates={candidates} viewsIn={st?.views_in ?? null} />
        )}

        {tab === 'code' && <SourceView pkey={def.key} />}
      </div>
    </>
  )
}
