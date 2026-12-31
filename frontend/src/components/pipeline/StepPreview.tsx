/**
 * 実行前の案内（結果・データ・3D・比較タブで、まだ結果が無いときに表示）。
 *
 * - まだ見られない理由と、実行すると何が出るか（手法の outputs。backend の plugin.py / 各プラグインに書いてある）
 * - 実行は区画の上の「▶ ここまで実行」で行う（同じボタンを何度も出さない）
 * - 「データ読込」では、読み込む前のデータの概要（サンプル数・STL の対応状況）をその場で表示
 */
import { useEffect, useState } from 'react'
import { api, errMsg } from '../../api'
import type { DatasetPreview, PluginDef } from '../../types'
import s from '../../App.module.css'
import ui from '../../ui.module.css'

interface Props {
  def: PluginDef
  reason: string                 // なぜまだ表示できないか
  root?: string                  // データ読込のときだけ: データのフォルダ
  onShow3D?: () => void          // データ読込のときだけ: 3D タブへ
}

export function StepPreview({ def, reason, root, onShow3D }: Props) {
  const [ds, setDs] = useState<DatasetPreview | null>(null)
  const [dsErr, setDsErr] = useState<string | null>(null)

  useEffect(() => {
    if (!root) return
    let alive = true
    api.datasetPreview(root).then((p) => { if (alive) { setDs(p); setDsErr(null) } }).catch((e) => { if (alive) { setDs(null); setDsErr(errMsg(e)) } })
    return () => { alive = false }
  }, [root])

  return (
    <>
      <p>{reason}</p>
      {dsErr && <div className={`${ui.note} ${ui.err}`} role="alert">× フォルダを読めませんでした。「設定」のデータのフォルダを確かめてください。（{dsErr}）</div>}
      {ds && (
        <div className={s.box}>
          <h3>読み込む前のデータ</h3>
          <dl className={s.facts}>
            <dt>フォルダ</dt><dd><code>{ds.root}</code></dd>
            <dt>サンプル</dt><dd>{ds.samples.length} 件</dd>
            <dt>STL</dt><dd>{ds.counts.missing > 0 ? <span className={`${ui.badge} ${ui.warn}`}>! 未設定 {ds.counts.missing} 件</span> : 'すべて決まっています'}</dd>
            <dt>鋳造条件</dt><dd>{ds.samples.filter((x) => x.conditions).length} 件にあり</dd>
          </dl>
          {ds.warnings.map((w) => <div key={w} className={`${ui.note} ${ui.warn}`}>! {w}</div>)}
          {onShow3D && ds.samples.length > 0 && <button className={`${ui.btn} ${ui.sm}`} onClick={onShow3D}>3D で確かめる（実行しなくても見られます）</button>}
        </div>
      )}
      {def.outputs.length > 0 && (
        <div className={s.box}>
          <h3>実行すると、次が出ます</h3>
          <ul className={s.list}>{def.outputs.map((o) => <li key={o}>{o}</li>)}</ul>
        </div>
      )}
    </>
  )
}
