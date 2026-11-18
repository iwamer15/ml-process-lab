/**
 * 枝の比較: 評価のステップ（精度評価・全点で精度評価）の結果を、枝ごとに 1 行ずつ並べる。
 * 「枝」は根からそのステップまでの道すじ。全部の枝に共通する前半は省いて、違うところだけを出す。
 */
import type { PluginDef, StepConfig, StepState } from '../../types'
import { ancestorsOf } from '../../usePipeline'
import { fmt } from '../Charts'
import s from './BranchCompare.module.css'

interface Props {
  steps: StepConfig[]
  state: Map<string, StepState>
  defs: Map<string, PluginDef>
  onSelect: (uid: string) => void
}

export function BranchCompare({ steps, state, defs, onSelect }: Props) {
  const evals = steps.filter((x) => defs.get(x.key)?.category === 'evaluate'
    && state.get(x.uid)?.report?.summary.some(([, v]) => typeof v === 'number'))   // 数値の指標がある評価だけ（モデルの保存などは除く）
  if (!evals.length) {
    return <div className={s.empty}>評価のステップ（精度評価など）を実行すると、ここに枝ごとの結果が並びます。
      枝を作るには、ノードの「⎘」（下流ごと複製）か、1 つのノードの右の点から 2 本目の線を引いてください。</div>
  }
  const paths = new Map(evals.map((x) => [x.uid, ancestorsOf(steps, x.uid)]))
  // 全部の枝に共通する前半（同じステップ）を数える
  const all = [...paths.values()]
  let common = 0
  while (common < Math.min(...all.map((p) => p.length)) - 1 && all.every((p) => p[common].uid === all[0][common].uid)) common++
  // 評価の手法ごとに表を分ける（見る指標が手法ごとに違うため）
  const byKey = new Map<string, StepConfig[]>()
  for (const x of evals) byKey.set(x.key, [...(byKey.get(x.key) ?? []), x])
  return (
    <div className={s.wrap}>
      <p className={s.muted}>評価のステップの結果を枝ごとに並べます。「枝」の欄は、全部の枝に共通する前半（{common} ステップ）と評価のステップを省いています。行を押すとそのステップを開きます。</p>
      {[...byKey.entries()].map(([key, rows]) => {
        const keys = [...new Set(rows.flatMap((x) => state.get(x.uid)!.report!.summary.map(([k]) => k)))].slice(0, 7)
        return (
          <section key={key}>
            <h4 className={s.title}>{defs.get(key)?.name ?? key}</h4>
            <div className={s.scroll}>
              <table className={s.table}>
                <thead><tr><th>枝（違うところ）</th>{keys.map((k) => <th key={k}>{k}</th>)}</tr></thead>
                <tbody>
                  {rows.map((x) => {
                    const sum = new Map(state.get(x.uid)!.report!.summary)
                    const branch = paths.get(x.uid)!.slice(common, -1).filter((p) => p.enabled && defs.get(p.key)?.category !== 'evaluate')
                    return (
                      <tr key={x.uid} onClick={() => onSelect(x.uid)}>
                        <td className={s.path}>
                          {branch.length ? branch.map((p, j) => (
                            <span key={p.uid} style={{ ['--cat' as string]: `var(--c-${defs.get(p.key)?.category ?? 'evaluate'})` }}>
                              {j > 0 && <i>→</i>}<b>{defs.get(p.key)?.name ?? p.key}</b>
                            </span>
                          )) : <span className={s.muted}>（共通部分のみ）</span>}
                        </td>
                        {keys.map((k) => <td key={k} className={typeof sum.get(k) === 'number' ? s.num : ''}>{sum.has(k) ? fmt(sum.get(k)) : '—'}</td>)}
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
