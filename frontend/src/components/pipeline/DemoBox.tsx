/** 「データ読込」の設定タブに出す、デモデータ作成フォーム */
import { useState } from 'react'
import s from '../../App.module.css'

export function DemoBox({ onDemo, disabled }: { onDemo: (samples: number, points: number) => Promise<void>; disabled: boolean }) {
  const [n, setN] = useState(14)
  const [points, setPoints] = useState(80000)
  const [busy, setBusy] = useState(false)
  return (
    <div className={s.sub}>
      <h3>デモデータを作る</h3>
      <p className={s.muted}>板＋ボス＋押湯の形状と、注湯温度・金型温度・冷やし金をランダムに変えた STL＋凝固時間 CSV を data/demo に作ります。</p>
      <div className={s.rowInline}>
        <label>サンプル数 <input type="number" value={n} min={2} max={200} onChange={(e) => setN(Number(e.target.value))} /></label>
        <label>点数/サンプル
          <select value={points} onChange={(e) => setPoints(Number(e.target.value))}>
            {[30000, 80000, 200000, 1000000].map((v) => <option key={v} value={v}>{v.toLocaleString()}</option>)}
          </select>
        </label>
        <button className={s.btn} disabled={busy || disabled}
          onClick={async () => { setBusy(true); await onDemo(n, points); setBusy(false) }}>{busy ? '作成中…' : '作成'}</button>
      </div>
    </div>
  )
}
