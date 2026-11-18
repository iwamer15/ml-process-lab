/**
 * 枝の比較: 枝（根から末端までの道すじ）ごとに、末端のステップの結果を 1 行ずつ並べる。
 * 末端が書き出しなら出力先・行数・大きさ、ほかの処理ならその結果の要約と、行数 × 列数を出す。
 * 「枝」の欄は、全部の枝に共通する前半を省いて、違うところだけを出す。
 */
import type { PluginDef, StepConfig, StepState } from '../../types'
import { ancestorsOf, childrenOf } from '../../usePipeline'
import { fmt } from '../Charts'
import { shortCount } from './PipelineCanvas'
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
    return <div className={s.empty}>実行すると、ここに枝ごとの結果（末端のステップ）が並びます。
      枝を作るには、ノードの「⎘」（下流ごと複製）か、1 つのノードの右の点から 2 本目の線を引いてください。</div>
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
    <div className={s.wrap}>
      <p className={s.muted}>枝ごとに、末端のステップの結果を並べます。「枝」の欄は、全部の枝に共通する前半（{common} ステップ）を省いています。行を押すとそのステップを開きます。</p>
      {[...byKey.entries()].map(([key, rows]) => {
        const keys = [...new Set(rows.flatMap((x) => state.get(x.uid)!.report?.summary.map(([k]) => k) ?? []))].slice(0, 6)
        return (
          <section key={key}>
            <h4 className={s.title}>末端: {defs.get(key)?.name ?? key}</h4>
            <div className={s.scroll}>
              <table className={s.table}>
                <thead><tr><th>枝（違うところ）</th><th>行 × 列</th>{keys.map((k) => <th key={k}>{k}</th>)}</tr></thead>
                <tbody>
                  {rows.map((x) => {
                    const st = state.get(x.uid)!
                    const sum = new Map(st.report?.summary ?? [])
                    const branch = paths.get(x.uid)!.slice(common, -1).filter((p) => p.enabled)
                    const v = st.views_out
                    return (
                      <tr key={x.uid} onClick={() => onSelect(x.uid)}>
                        <td className={s.path}>
                          {branch.length ? branch.map((p, j) => (
                            <span key={p.uid} style={{ ['--cat' as string]: `var(--c-${defs.get(p.key)?.category ?? 'split'})` }}>
                              {j > 0 && <i>→</i>}<b>{defs.get(p.key)?.name ?? p.key}</b>
                            </span>
                          )) : <span className={s.muted}>（共通部分のみ）</span>}
                        </td>
                        <td className={s.num}>{v ? `${shortCount(v.rows)} × ${v.cols.length}` : '—'}</td>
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
