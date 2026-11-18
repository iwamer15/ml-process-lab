/**
 * 実行前の案内（結果・3D・比較タブで、まだ結果が無いときに表示）。
 *
 * - 実行すると何が出るか（手法の outputs。backend の plugin.py / 各プラグインに書いてある）
 * - 「▶ このステップまで実行」: 下流の重い処理やほかの枝を待たずに、このステップまでの結果を見る
 * - 「データ読込」では、読み込む前のデータの概要（サンプル数・STL の対応状況・列）をその場で表示
 */
import { useEffect, useState } from 'react'
import { api } from '../../api'
import type { DatasetPreview, PluginDef } from '../../types'
import s from '../../App.module.css'

interface Props {
  def: PluginDef
  reason: string                 // なぜまだ表示できないか
  root?: string                  // データ読込のときだけ: データのフォルダ
  running: boolean
  onRunUpTo?: () => void
  onShow3D?: () => void          // データ読込のときだけ: 3D タブへ
}

export function StepPreview({ def, reason, root, running, onRunUpTo, onShow3D }: Props) {
  const [ds, setDs] = useState<DatasetPreview | null>(null)
  const [dsErr, setDsErr] = useState<string | null>(null)
  const isLoad = def.category === 'load'

  useEffect(() => {
    if (!isLoad || !root) return
    api.datasetPreview(root).then((p) => { setDs(p); setDsErr(null) }).catch((e) => { setDs(null); setDsErr(String(e.message ?? e)) })
  }, [isLoad, root])

  return (
    <div className={s.preview}>
      <p className={s.previewReason}>{reason}</p>

      {isLoad && (
        <div className={s.previewBox}>
          <h3>読み込む前のデータ</h3>
          {dsErr && <div className={s.errText}>{dsErr}</div>}
          {ds && (
            <dl className={s.previewFacts}>
              <dt>フォルダ</dt><dd><code>{ds.root}</code></dd>
              <dt>サンプル</dt><dd>{ds.samples.length} 件</dd>
              <dt>STL</dt>
              <dd>
                {ds.counts.override > 0 && `個別指定 ${ds.counts.override}・`}
                {ds.counts.rule > 0 && `ルール ${ds.counts.rule}・`}
                {ds.counts.default > 0 && `同じフォルダ ${ds.counts.default}・`}
                {ds.counts.missing > 0 ? <b className={s.warnText}>未設定 {ds.counts.missing}</b> : 'すべて決まっています'}
              </dd>
              <dt>鋳造条件</dt><dd>{ds.samples.filter((x) => x.conditions).length} / {ds.samples.length} 件にあり</dd>
            </dl>
          )}
          {ds?.warnings.map((w) => <div key={w} className={s.warnText}>⚠ {w}</div>)}
          {onShow3D && ds && ds.samples.length > 0 && (
            <button className={s.btnSm} onClick={onShow3D}>3D で CSV の値と STL を確認する（実行不要）</button>
          )}
        </div>
      )}

      {def.outputs.length > 0 && (
        <div className={s.previewBox}>
          <h3>実行すると、ここに次が出ます</h3>
          <ul className={s.previewList}>{def.outputs.map((o) => <li key={o}>{o}</li>)}</ul>
        </div>
      )}

      {onRunUpTo && (
        <div className={s.rowInline}>
          <button className={`${s.btn} ${s.primaryLight}`} disabled={running} onClick={onRunUpTo}>▶ このステップまで実行</button>
          <span className={s.muted}>下流やほかの枝を待たずに、ここまでの結果だけを見られます（全体の実行は右上の「▶ 実行」）</span>
        </div>
      )}
    </div>
  )
}
