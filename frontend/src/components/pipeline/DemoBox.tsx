/** 「データ読込」の設定タブに出す、デモデータの作成。data/demo に作るので、既にあれば上書きになることを先に示す */
import { useState } from 'react'
import { errMsg } from '../../api'
import s from '../../App.module.css'
import ui from '../../ui.module.css'

export function DemoBox({ onDemo, disabled, existing }: { onDemo: (samples: number, points: number) => Promise<void>; disabled: boolean; existing: number }) {
  const [n, setN] = useState(14)
  const [points, setPoints] = useState(80000)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const ok = Number.isInteger(n) && n >= 2 && n <= 200
  return (
    <details className={ui.fold}>
      <summary>デモデータ<small>{existing ? `${existing} 件あり` : 'まだありません'}</small></summary>
      <div className={ui.foldBody}>
        <p>手元にデータがないときの練習用です。形状と鋳造条件が少しずつ違う STL と凝固時間の CSV を、data/demo に作ります。</p>
        <div className={ui.row}>
          <label className={ui.field}><span className={ui.label}>サンプル数</span>
            <input className={`${ui.input} ${s.short}`} type="number" value={n || ''} min={2} max={200} onChange={(e) => setN(Number(e.target.value))} /></label>
          <label className={ui.field}><span className={ui.label}>1 件の点数</span>
            <select className={`${ui.input} ${s.short}`} value={points} onChange={(e) => setPoints(Number(e.target.value))}>
              {[30000, 80000, 200000, 1000000].map((v) => <option key={v} value={v}>{v.toLocaleString()}</option>)}
            </select></label>
        </div>
        {!ok && <div className={`${ui.note} ${ui.err}`}>× サンプル数は 2〜200 にしてください</div>}
        {existing > 0 && ok && <div className={`${ui.note} ${ui.warn}`}>! 今あるデモデータ {existing} 件のうち、先頭の {Math.min(existing, n)} 件を上書きします。元には戻せません。</div>}
        {err && <div className={`${ui.note} ${ui.err}`} role="alert">× 作れませんでした: {err}</div>}
        <div><button className={ui.btn} disabled={busy || disabled || !ok}
          onClick={async () => { setBusy(true); setErr(null); try { await onDemo(n, points) } catch (e) { setErr(errMsg(e)) } setBusy(false) }}>
          {busy ? '作っています…' : existing ? `${n} 件で作り直す` : `${n} 件作る`}</button></div>
      </div>
    </details>
  )
}
