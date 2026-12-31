/**
 * 図で選んだ処理の詳細（右の区画の中身）。
 * 見出しで同じ分類の別の手法に切り替えられる。タブで 設定 / 結果 / データ / 3D / 比較 / 解説 / コード を切り替える。
 * 「データ読込」は特別扱い:
 *   設定タブ … データセットの組み立て（STL の対応付け）とデモデータ作成
 *   3D タブ  … 実行しなくても、読み込む前のデータ（CSV の値＋STL）を確認できる
 */
import { useState, type ReactNode } from 'react'
import { Item, ReportView } from '../Charts'
import { DatasetPanel } from '../DatasetPanel'
import { DatasetPreview3D } from '../DatasetPreview3D'
import { DataTable } from '../DataTable'
import { FieldPanel } from '../FieldPanel'
import { ComparePanel, ParamForm, PluginDoc, SourceView } from '../Parts'
import { DETAIL_TABS, STATUS, type DetailTab } from '../../constants'
import type { Catalog, PluginDef, StepConfig, StepState, StepWarning } from '../../types'
import type { LiveField } from '../../useRun'
import { descendantsOf } from '../../usePipeline'
import { DemoBox } from './DemoBox'
import { StepPreview } from './StepPreview'
import s from '../../App.module.css'
import ui from '../../ui.module.css'

interface Props {
  cfg: StepConfig
  def: PluginDef
  st?: StepState
  tab: DetailTab
  setTab: (t: DetailTab) => void
  runId?: string
  running: boolean
  catalog: Catalog
  liveField?: LiveField                       // 実行中の途中経過（3D のリアルタイム表示。プラグインが ctx.live_field で送る）
  onParam: (name: string, value: unknown) => void
  datasets: { path: string; samples: number }[]
  targetCols: string[]                        // 目的変数の候補（読込フォルダの CSV の列）
  onDemo: (samples: number, points: number) => Promise<void>
  onRunUpTo: () => void                       // このステップまで実行
  warnings: StepWarning[]                     // 順番の点検（この処理の注意）
  onChangeMethod: (key: string) => void       // 同じ分類の別の手法に切り替える
  steps: StepConfig[]
  defs: Map<string, PluginDef>
  dirty: boolean                              // 前回の実行から設定が変わった
  dataVersion: number
  onToggle: (enabled: boolean) => void
  onDuplicate: () => void
  onRemove: () => void
  onParent: (uid: string | null) => void      // 入力元をつなぎ替える
  tools: ReactNode                            // 見出しの右（広げる・閉じる）
  back: ReactNode                             // 狭い画面での「図に戻る」
}

export function StepDetail({ cfg, def, st, tab, setTab, runId, running, catalog, liveField, onParam, datasets, targetCols, onDemo, onRunUpTo, warnings, onChangeMethod,
  steps, defs, dirty, dataVersion, onToggle, onDuplicate, onRemove, onParent, tools, back }: Props) {
  const catLabel = catalog.categories.find((c) => c.key === def.category)
  const columns = st?.views_in?.cols ?? []
  const live = Object.values(st?.live ?? {})
  const firstGroup = st?.report?.items.find((i) => i.group)?.group
  // 比較の相手: 列ごとの変換どうし（標準化と正規化をまたいで比べられる）、それ以外は同じ分類
  const candidates = catalog.plugins.filter((p) => (def.kind === 'column' ? p.kind === 'column' : p.category === def.category) && p.category !== 'load')
  const canCompare = st?.status === 'done' && !!runId && def.category !== 'load' && def.category !== 'export'
  const isLoad = def.category === 'load'
  const root = String(cfg.params.root ?? '')
  const [previewSample, setPreviewSample] = useState<string | null>(null)   // 3D で確認するサンプル（読込のみ）
  const sameCategory = catalog.plugins.filter((p) => p.category === def.category)
  // 列を選ぶ設定の候補: このステップに入ってくる列（実行後に分かる）
  const vin = st?.views_in
  const anyColumns = vin ? ['x', 'y', 'z', ...(vin.target ? [vin.target_name] : []), ...vin.cols, ...vin.extra] : []

  const sv = STATUS[!cfg.enabled ? 'skipped' : st?.status ?? 'none']
  // 入力元に選べる処理（自分より後ろの処理を選ぶと輪になるので除く）
  const after = descendantsOf(steps, cfg.uid)
  const parents = steps.filter((x) => !after.has(x.uid))
  const demo = datasets.find((d) => d.path === 'demo')?.samples ?? 0

  return (
    <>
      <div className={s.drawerHead}>
        <div className={s.headRow} style={{ ['--lane' as string]: `var(--c-${def.category})` }}>
          {back}
          <span className={s.cat}>{catLabel?.label}</span>
          <span className={`${ui.badge} ${sv.tone ? ui[sv.tone] : ''}`}>{sv.mark} {sv.label}{st?.status === 'done' && st.elapsed > 0 ? ` ${st.elapsed.toFixed(1)} 秒` : st?.status === 'running' ? ` ${(st.progress * 100).toFixed(0)}%` : ''}</span>
          {dirty && <span className={`${ui.badge} ${ui.warn}`} title="今の設定の結果を見るには、もう一度実行してください">! 設定を変更</span>}
          {tools}
        </div>
        <div className={s.headRow}>
          {sameCategory.length > 1 ? (
            <select className={`${ui.input} ${s.name}`} aria-label="手法" value={def.key} disabled={running} title="同じ分類の別の手法に切り替える（設定は既定値に戻ります）"
              onChange={(e) => onChangeMethod(e.target.value)}>
              {sameCategory.map((p) => <option key={p.key} value={p.key}>{p.name}</option>)}
            </select>
          ) : <h2 className={s.name}>{def.name}</h2>}
          <button className={ui.btn} disabled={running} onClick={() => { onRunUpTo(); document.getElementById(`tab-${tab}`)?.focus() }} title={running ? '実行中です' : '後ろの処理やほかの枝を待たずに、この処理までの結果を見る'}>▶ ここまで実行</button>
        </div>
        <div className={s.tabs} role="tablist" onKeyDown={(e) => {
          const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
          if (!step) return
          const k = DETAIL_TABS[(DETAIL_TABS.findIndex(([x]) => x === tab) + step + DETAIL_TABS.length) % DETAIL_TABS.length][0]
          setTab(k); document.getElementById(`tab-${k}`)?.focus()
        }}>
          {DETAIL_TABS.map(([k, label]) => (
            // タブは常に押せる。結果がまだ無いタブでは、理由と、実行すると何が出るかを案内する
            <button key={k} id={`tab-${k}`} role="tab" aria-selected={tab === k} aria-controls="tab-body" tabIndex={tab === k ? 0 : -1} onClick={() => setTab(k)}>{label}</button>
          ))}
        </div>
      </div>

      <div className={s.drawerBody} id="tab-body" role="tabpanel" aria-labelledby={`tab-${tab}`}>
        {warnings.map((w) => (
          <div key={w.message} className={`${ui.note} ${w.level === 'error' ? ui.err : ui.warn}`}>{w.level === 'error' ? '× このままでは実行できません: ' : '! '}{w.message}</div>
        ))}

        {tab === 'result' && <>
          {st?.status === 'running' && <><span className={ui.bar}><i style={{ width: `${st.progress * 100}%` }} /></span><span className={ui.muted}>{st.message || '計算しています…'}</span></>}
          {st?.status === 'error' && (
            <div className={`${ui.note} ${ui.err}`} role="alert"><b>× この処理で失敗しました</b><div>{st.error}</div><div>「設定」を見直してから、もう一度実行してください。</div>
              {st.trace && <details><summary>詳しい情報</summary><pre className={s.trace}>{st.trace}</pre></details>}</div>
          )}
          {/* 途中経過のグラフ（実行中だけ。完了後は結果の中に同じ図が入る） */}
          {live.length > 0 && st?.status === 'running' && <div className={s.liveGrid}>{live.map((it) => <Item key={it.key} it={it} />)}</div>}
          {st?.report
            ? <ReportView report={st.report} />
            : st?.status === 'skipped' ? <p>この処理は使わない設定です。「設定」の「つながりと操作」で、使うように戻せます。</p>
              : (!st || st.status === 'pending' || st.status === 'blocked' || st.status === 'cancelled') && (
                <StepPreview key={dataVersion} def={def} root={isLoad ? root : undefined}
                  reason={!st ? 'まだ実行していません。上の「▶ ここまで実行」で、この処理までの結果を見られます。' : st.status === 'blocked' ? '前の処理で失敗したため、実行されませんでした。' : st.status === 'cancelled' ? '途中で止まったため、結果がありません。' : '順番を待っています。'}
                  onShow3D={isLoad ? () => setTab('3d') : undefined} />
              )}
          {liveField && st?.status === 'running' && runId && (
            <section className={ui.stackS}>
              <h3>途中経過</h3>
              <FieldPanel runId={runId} refId={cfg.uid} viewsIn={null} viewsOut={st.views_in} live={liveField} modifies={false} />
            </section>
          )}
        </>}

        {tab === 'data' && (runId && st?.views_out
          ? <DataTable runId={runId} refId={cfg.uid} viewsIn={st.views_in} viewsOut={st.views_out} modifies={def.modifies && !isLoad} />
          : <StepPreview def={def} reason="実行すると、処理前と処理後の表の中身を見られます。" />)}

        {tab === '3d' && isLoad && <DatasetPreview3D key={dataVersion} root={root} sample={previewSample} onSample={setPreviewSample} />}
        {tab === '3d' && !isLoad && !(runId && st?.views_out) && <StepPreview def={def} reason="実行すると、処理前と処理後のデータを形状の上に色で見られます。" />}
        {tab === '3d' && !isLoad && runId && st?.views_out && (
          <FieldPanel runId={runId} refId={cfg.uid} viewsIn={st.views_in} viewsOut={st.views_out} live={liveField}
            prefer={firstGroup} modifies={def.modifies && !isLoad} />
        )}

        {tab === 'doc' && <PluginDoc p={def} />}

        {tab === 'params' && <>
          <p className={ui.muted}>{def.summary}</p>
          <ParamForm specs={def.params} values={cfg.params} onChange={onParam} disabled={running}
            columns={columns} targetCols={targetCols} datasets={datasets} anyColumns={anyColumns} />
          {!vin && def.params.some((p) => p.type === 'columns' || p.type === 'anycolumns') && (
            <p className={ui.muted}>今は CSV の列を並べています。手前まで実行すると、実際に入ってくる列に変わります。</p>
          )}
          {isLoad && <DatasetPanel key={dataVersion} root={root} disabled={running} onShow3D={(name) => { setPreviewSample(name); setTab('3d') }} />}
          {isLoad && <DemoBox onDemo={onDemo} disabled={running} existing={demo} />}
          <details className={ui.fold}>
            <summary>つながりと操作<small>{isLoad ? '' : cfg.parent ? `入力元: ${defs.get(steps.find((x) => x.uid === cfg.parent)?.key ?? '')?.name ?? '—'}` : '入力元なし'}</small></summary>
            <div className={ui.foldBody}>
              {!isLoad && <>
                <label className={ui.field}><span className={ui.label}>入力元</span>
                  <select className={ui.input} value={cfg.parent ?? ''} disabled={running} onChange={(e) => onParent(e.target.value || null)}>
                    <option value="">つながない</option>
                    {parents.map((x, i) => <option key={x.uid} value={x.uid}>{i + 1}. {defs.get(x.key)?.name ?? x.key}</option>)}
                  </select>
                  <span className={ui.muted}>図で線を引くのと同じです</span>
                </label>
                <label className={ui.inline}><input type="checkbox" checked={cfg.enabled} disabled={running} onChange={(e) => onToggle(e.target.checked)} />この処理を使う（外すと、データをそのまま次へ渡します）</label>
              </>}
              <div className={ui.row}>
                {!isLoad && <button className={ui.btn} disabled={running} title="ここから後ろを複製して、手法を変えて比べる" onClick={onDuplicate}>枝として複製</button>}
                <button className={`${ui.btn} ${ui.danger}`} disabled={running} onClick={onRemove}>この処理を外す</button>
              </div>
            </div>
          </details>
        </>}

        {tab === 'compare' && !canCompare && (
          isLoad || def.category === 'export'
            ? <p>{isLoad ? '読込には、比べる相手の手法がありません。' : '書き出しはファイルを作るだけなので、比べる手法がありません。処理を変えて書き出すには、枝ごとに書き出しを置いてください。'}</p>
            : <StepPreview def={def} reason="実行すると、同じ入力に別の手法をかけて、結果を横に並べられます。" />
        )}
        {tab === 'compare' && canCompare && (
          <ComparePanel runId={runId!} uid={cfg.uid} current={def} currentReport={st?.report ?? null}
            candidates={candidates} viewsIn={st?.views_in ?? null} />
        )}

        {tab === 'code' && <SourceView pkey={def.key} />}
      </div>
    </>
  )
}
