/**
 * 「データ」タブ: そのステップの入力（処理前）／出力（処理後）の表を、行 × 列のまま見る。
 * 列は役割ごとに色分け（座標・目的変数・特徴量・使わない列・予測）。列名を押すと並べ替え。
 * 1 ページ 100 行。データはサーバ側（runner.table_of）で切り出して送る。
 */
import { useEffect, useState } from 'react'
import { api, errMsg } from '../api'
import type { TablePage, Views } from '../types'
import { fmt } from './Charts'
import s from './DataTable.module.css'

const PAGE = 100
const ROLE_CLASS: Record<string, string> = { 座標: 'r_xyz', 目的変数: 'r_target', 特徴量: 'r_feat', 使わない列: 'r_extra', 予測: 'r_pred', 情報: 'r_info' }

interface Props {
  runId: string
  refId: string
  viewsIn: Views | null
  viewsOut: Views | null
  modifies: boolean      // データを変えるステップか（変えないなら処理前／後の切り替えは出さない）
}

export function DataTable({ runId, refId, viewsIn, viewsOut, modifies }: Props) {
  const [which, setWhich] = useState<'in' | 'out'>('out')
  const [sample, setSample] = useState('')
  const [sort, setSort] = useState<{ col: string; desc: boolean } | null>(null)
  const [offset, setOffset] = useState(0)
  const [page, setPage] = useState<TablePage | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const views = which === 'in' ? viewsIn : viewsOut

  useEffect(() => { setOffset(0) }, [which, sample, sort, refId])
  useEffect(() => {
    let alive = true
    api.table(runId, refId, which, { offset, limit: PAGE, sample, sort: sort?.col, desc: sort?.desc })
      .then((p) => { if (alive) { setPage(p); setErr(null) } })
      .catch((e) => { if (alive) { setPage(null); setErr(errMsg(e)) } })
    return () => { alive = false }
  }, [runId, refId, which, offset, sample, sort])

  return (
    <div className={s.wrap}>
      <div className={s.bar}>
        {modifies && viewsIn && (
          <span className={s.seg}>
            <button className={which === 'in' ? s.on : ''} onClick={() => setWhich('in')}>処理前（{viewsIn.rows.toLocaleString()} 行）</button>
            <button className={which === 'out' ? s.on : ''} onClick={() => setWhich('out')}>処理後（{viewsOut?.rows.toLocaleString()} 行）</button>
          </span>
        )}
        <label>サンプル
          <select value={sample} onChange={(e) => setSample(e.target.value)}>
            <option value="">すべて</option>
            {views?.samples.map((x) => <option key={x}>{x}</option>)}
          </select>
        </label>
        {page && (
          <span className={s.muted}>
            {page.total.toLocaleString()} 行中 {Math.min(page.total, offset + 1).toLocaleString()}〜{Math.min(page.total, offset + PAGE).toLocaleString()} 行目
            {sort && `（${sort.col} の${sort.desc ? '大きい' : '小さい'}順）`}
          </span>
        )}
        <span className={s.pager}>
          <button disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>← 前</button>
          <button disabled={!page || offset + PAGE >= page.total} onClick={() => setOffset(offset + PAGE)}>次 →</button>
        </span>
      </div>
      <div className={s.legend}>
        {['座標', '目的変数', '特徴量', '使わない列', '予測'].map((r) => <span key={r} className={s[ROLE_CLASS[r]]}>{r}</span>)}
        <span className={s.muted}>列名を押すと並べ替え</span>
      </div>
      {err && <div className={s.error}>{err}</div>}
      {page && (
        <div className={s.scroll}>
          <table className={s.table}>
            <thead>
              <tr>{page.columns.map((c) => (
                <th key={c.name} className={s[ROLE_CLASS[c.role] ?? 'r_info']} title={c.role}
                  onClick={() => c.role !== '情報' && setSort((x) => ({ col: c.name, desc: x?.col === c.name ? !x.desc : true }))}>
                  {c.name}{sort?.col === c.name ? (sort.desc ? ' ▼' : ' ▲') : ''}
                </th>
              ))}</tr>
            </thead>
            <tbody>{page.rows.map((r, i) => (
              <tr key={offset + i}>{r.map((v, j) => <td key={j} className={typeof v === 'number' ? s.num : ''}>{fmt(v)}</td>)}</tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </div>
  )
}
