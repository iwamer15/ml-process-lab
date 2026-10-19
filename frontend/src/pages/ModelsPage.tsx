/**
 * モデル・予測: 保存したモデル（data/models/*.joblib）の一覧と、新しい形状の予測。
 *
 * 予測するサンプルの指定は 2 通り:
 *   ・データのフォルダから選ぶ … データセットの組み立て（STL の個別指定・ルール）どおりの STL で予測
 *   ・パスを入力する       … サンプルのフォルダか結果 CSV（STL は同じフォルダから探す）
 * 予測 CSV の出力先に surrogate-manager の data/results を選ぶと、manager の閉ループ解析で開ける。
 */
import { useEffect, useState } from 'react'
import { api, errMsg } from '../api'
import { fmt } from '../components/Charts'
import type { DatasetPreview, PredictResult, SavedModel } from '../types'
import s from '../App.module.css'

type Mode = 'dataset' | 'path'

export function ModelsPage({ root: pipelineRoot }: { root: string }) {
  const [models, setModels] = useState<SavedModel[]>([])
  const [dirs, setDirs] = useState<{ path: string; label: string }[]>([])
  const [model, setModel] = useState('')
  const [mode, setMode] = useState<Mode>('dataset')
  const [root, setRoot] = useState(pipelineRoot)           // 初期値はパイプラインの読込のフォルダ
  const [dataset, setDataset] = useState<DatasetPreview | null>(null)
  const [name, setName] = useState('')
  const [path, setPath] = useState('')
  const [out, setOut] = useState('')
  const [busy, setBusy] = useState(false)
  const [results, setResults] = useState<PredictResult[]>([])
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    api.models().then((m) => { setModels(m); setModel((x) => x || m.find((y) => !y.error)?.file || '') }).catch((e) => setErr(errMsg(e)))
    api.outputDirs().then((d) => { setDirs(d); setOut((x) => x || d[0]?.path || '') }).catch(() => {})
  }, [])

  // データのフォルダのサンプル一覧（入力が止まってから読む）
  useEffect(() => {
    if (mode !== 'dataset' || !root) { setDataset(null); return }
    const t = setTimeout(() => {
      api.datasetPreview(root)
        .then((p) => { setDataset(p); setName((x) => (p.samples.some((y) => y.name === x) ? x : p.samples[0]?.name ?? '')) })
        .catch(() => setDataset(null))
    }, 400)
    return () => clearTimeout(t)
  }, [mode, root])

  const picked = dataset?.samples.find((x) => x.name === name)
  const ready = !!model && (mode === 'dataset' ? !!(root && name) : !!path)

  async function predict() {
    setBusy(true); setErr(null)
    try {
      const r = await api.predict(model, mode === 'dataset' ? { root, name } : { path }, out)
      setResults((x) => [r, ...x])
    } catch (e) { setErr(errMsg(e)) }
    setBusy(false)
  }

  return (
    <div className={s.lib}>
      <section className={s.newBox}>
        <b>保存したモデル</b>
        <span className={s.muted}>パイプラインの「評価 → モデルを保存」で data/models/ に保存されたもの。前処理・特徴量・標準化などの手順ごと入っています。</span>
        {models.length === 0 ? (
          <div className={s.previewBox}>
            <b>まだ保存したモデルがありません</b>
            <ol className={s.previewList}>
              <li>「パイプライン」の「評価」に「モデルを保存」を置く（既定のレシピには入っています）</li>
              <li>右上の「▶ 実行」で最後まで実行する</li>
              <li>この画面に戻ると、保存したモデルが一覧に出ます</li>
            </ol>
          </div>
        ) : (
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
        <span className={s.muted}>STL ＋ ボクセル座標の CSV（実測の列があれば誤差も計算）から予測し、x, y, z, 予測値 の CSV を出力します。</span>
        <div className={s.rowInline}>
          <label><input type="radio" checked={mode === 'dataset'} onChange={() => setMode('dataset')} /> データのフォルダから選ぶ（STL はデータセットの組み立てどおり）</label>
          <label><input type="radio" checked={mode === 'path'} onChange={() => setMode('path')} /> パスを入力する</label>
        </div>
        {mode === 'dataset' ? (
          <>
            <div className={s.rowInline}>
              <label>データのフォルダ <input style={{ width: 320 }} value={root} onChange={(e) => setRoot(e.target.value)} placeholder="例: demo または C:\CAE\new_parts" /></label>
              <label>サンプル
                <select value={name} onChange={(e) => setName(e.target.value)} disabled={!dataset?.samples.length}>
                  {dataset?.samples.map((x) => <option key={x.name} value={x.name}>{x.name}{x.stl ? '' : '（STL 未設定）'}</option>)}
                </select>
              </label>
            </div>
            {picked && (
              <span className={s.muted}>
                結果 CSV: <code>{picked.csv}</code>・STL: <code>{picked.stl ?? '未設定（STL を使う特徴量があると予測できません）'}</code>
              </span>
            )}
            {root && dataset && !dataset.samples.length && <span className={s.errText}>このフォルダに結果 CSV が見つかりません</span>}
          </>
        ) : (
          <div className={s.rowInline}>
            <label>サンプル <input style={{ width: 360 }} value={path} onChange={(e) => setPath(e.target.value)} placeholder="例: demo/sample_003 または C:\CAE\new_part" /></label>
          </div>
        )}
        <div className={s.rowInline}>
          <label>出力先 <input style={{ width: 460 }} list="mlab-outdirs" value={out} onChange={(e) => setOut(e.target.value)} /></label>
          <datalist id="mlab-outdirs">{dirs.map((d) => <option key={d.path} value={d.path}>{d.label}</option>)}</datalist>
          <button className={s.btn} disabled={!ready || busy} onClick={predict}>{busy ? '予測中…' : '予測'}</button>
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
