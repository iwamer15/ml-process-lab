/**
 * 枝の比較: 枝（根から末端までの道すじ）ごとに、末端のステップの結果を 1 行ずつ並べる。
 * 末端が書き出しなら出力先・行数・大きさ、ほかの処理ならその結果の要約と、行数 × 列数を出す。
 * 「枝」の欄は、全部の枝に共通する前半を省いて、違うところだけを出す。
 */
import type { PluginDef, StepConfig, StepState } from '../../types'
import { ancestorsOf, childrenOf } from '../../usePipeline'
import { fmt } from '../Charts'
import { shortCount } from './PipelineCanvas'
import ui from '../../ui.module.css'
import s from './BranchCompare.module.css'

interface Props {
  steps: StepConfig[]
  state: Map<string, StepState>
  defs: Map<string, PluginDef>
  onSelect: (uid: string) => void
}

export function BranchCompare({ steps, state, defs, onSelect }: Props) {
  const ch = childrenOf(steps)
  const leaves = steps.filter((x) => !(ch.get(x.uid)?.length) && state.get(x.uid)?.status === 'done')
  if (leaves.length < 1) {
    return <div className={ui.stackS}>
      <p>実行すると、枝ごとの結果がここに並びます。</p>
      <p className={ui.muted}>枝は、処理の設定にある「枝として複製」か、1 つの処理の右の点から 2 本目の線を引いて作れます。</p>
    </div>
  }
  const paths = new Map(leaves.map((x) => [x.uid, ancestorsOf(steps, x.uid)]))
  // 全部の枝に共通する前半（同じステップ）を数える
  const all = [...paths.values()]
  let common = 0
  while (common < Math.min(...all.map((p) => p.length)) - 1 && all.every((p) => p[common].uid === all[0][common].uid)) common++
  // 末端の手法ごとに表を分ける（結果の項目が手法ごとに違うため）
  const byKey = new Map<string, StepConfig[]>()
  for (const x of leaves) byKey.set(x.key, [...(byKey.get(x.key) ?? []), x])
  return (
    <div className={ui.stack}>
      <p className={ui.muted}>枝ごとに、最後の処理の結果を並べます。全部の枝に共通する最初の {common} 個は省いています。</p>
      {[...byKey.entries()].map(([key, rows]) => {
        const keys = [...new Set(rows.flatMap((x) => state.get(x.uid)!.report?.summary.map(([k]) => k) ?? []))].slice(0, 6)
        return (
          <section key={key} className={ui.stackS}>
            <h3>{defs.get(key)?.name ?? key}で終わる枝</h3>
            <div className={ui.scroll}>
              <table className={ui.table}>
                <thead><tr><th>枝（違うところ）</th><th className={ui.num}>行 × 列</th>{keys.map((k) => <th key={k}>{k}</th>)}</tr></thead>
                <tbody>
                  {rows.map((x) => {
                    const st = state.get(x.uid)!
                    const sum = new Map(st.report?.summary ?? [])
                    const branch = paths.get(x.uid)!.slice(common, -1).filter((p) => p.enabled)
                    const v = st.views_out
                    return (
                      <tr key={x.uid} className={s.row} onClick={() => onSelect(x.uid)}>
                        <td>
                          <button className={s.path} title="この処理の結果を開く">
                            {branch.length ? branch.map((p, j) => <span key={p.uid}>{j > 0 && <i>→</i>}{defs.get(p.key)?.name ?? p.key}</span>) : '共通の処理だけ'}
                          </button>
                        </td>
                        <td className={ui.num}>{v ? `${shortCount(v.rows)} × ${v.cols.length}` : '—'}</td>
                        {keys.map((k) => <td key={k} className={typeof sum.get(k) === 'number' ? ui.num : s.long} title={String(sum.get(k) ?? '')}>{sum.has(k) ? fmt(sum.get(k)) : '—'}</td>)}
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </section>
        )
      })}
    </div>
  )
}
