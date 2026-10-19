/**
 * モデル・予測: 保存したモデル（data/models/*.joblib）の一覧と、新しい形状の予測。
 * 予測 CSV の出力先に surrogate-manager の data/results を選ぶと、manager の閉ループ解析で開ける。
 */
import { useEffect, useState } from 'react'
import { api, errMsg } from '../api'
import { fmt } from '../components/Charts'
import type { PredictResult, SavedModel } from '../types'
import s from '../App.module.css'

export function ModelsPage() {
  const [models, setModels] = useState<SavedModel[]>([])
  const [dirs, setDirs] = useState<{ path: string; label: string }[]>([])
  const [model, setModel] = useState('')
  const [sample, setSample] = useState('')
  const [out, setOut] = useState('')
  const [busy, setBusy] = useState(false)
  const [results, setResults] = useState<PredictResult[]>([])
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    api.models().then((m) => { setModels(m); setModel((x) => x || m.find((y) => !y.error)?.file || '') }).catch((e) => setErr(errMsg(e)))
    api.outputDirs().then((d) => { setDirs(d); setOut((x) => x || d[0]?.path || '') }).catch(() => {})
  }, [])
  return (
    <div className={s.lib}>
      <section className={s.newBox}>
        <b>保存したモデル</b>
        <span className={s.muted}>パイプラインの「評価 → モデルを保存」で data/models/ に保存されたもの。前処理・特徴量・標準化などの手順ごと入っています。</span>
        {models.length === 0 ? <span className={s.muted}>まだありません</span> : (
          <table className={s.modelTable}>
            <thead><tr><th></th><th>ファイル</th><th>モデル</th><th>目的変数</th><th>RMSE</th><th>R²</th><th>評価</th><th>手順</th><th>作成</th></tr></thead>
            <tbody>{models.map((m) => (
              <tr key={m.file} className={m.file === model ? s.modelSel : ''} onClick={() => !m.error && setModel(m.file)}>
                <td><input type="radio" readOnly checked={m.file === model} /></td>
                <td>{m.file}</td><td>{m.label ?? m.error}</td><td>{m.target}</td>
                <td>{fmt(m.rmse)}</td><td>{fmt(m.r2)}</td><td>{m.metrics_on ?? '—'}</td>
                <td title={m.transforms?.join(' → ')}>{m.steps} 処理＋{m.transforms?.length ?? 0} 変換</td><td>{m.created}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </section>
      <section className={s.newBox}>
        <b>新しい形状を予測</b>
        <span className={s.muted}>STL ＋ ボクセル座標の CSV（実測の列があれば誤差も計算）を置いたフォルダを指定します。結果は x, y, z, 予測値 の CSV で出力します。</span>
        <div className={s.rowInline}>
          <label>サンプル <input style={{ width: 360 }} value={sample} onChange={(e) => setSample(e.target.value)} placeholder="例: demo/sample_003 または C:\\CAE\\new_part" /></label>
        </div>
        <div className={s.rowInline}>
          <label>出力先 <input style={{ width: 460 }} list="mlab-outdirs" value={out} onChange={(e) => setOut(e.target.value)} /></label>
          <datalist id="mlab-outdirs">{dirs.map((d) => <option key={d.path} value={d.path}>{d.label}</option>)}</datalist>
          <button className={s.btn} disabled={!model || !sample || busy} onClick={async () => {
            setBusy(true); setErr(null)
            try { const r = await api.predict(model, sample, out); setResults((x) => [r, ...x]) } catch (e) { setErr(errMsg(e)) }
            setBusy(false)
          }}>{busy ? '予測中…' : '予測'}</button>
        </div>
        {dirs.length > 1 && <span className={s.muted}>出力先を「surrogate-manager の data/results」にすると、manager の「🧊 フィールド可視化」でそのまま開いて閉ループ解析できます。</span>}
        {err && <div className={s.errText}>{err}</div>}
        {results.map((r, i) => (
          <div key={i} className={s.okBox}>
            ✓ {r.sample}: {r.points.toLocaleString()} 点を {r.elapsed} 秒で予測（{r.model}）
            {r.rmse !== undefined && <>・RMSE {fmt(r.rmse)}・MAE {fmt(r.mae)}・R² {fmt(r.r2)}</>}
            <div><code>{r.output}</code></div>
          </div>
        ))}
      </section>
    </div>
  )
}
