/**
 * 手法ライブラリ: 収録している手法（プラグイン）の一覧と解説、新しい手法のひな形作成。
 * 一覧は backend/plugins/ のファイルから作られる（ファイルを足す・直すと自動で反映）。
 */
import { useState } from 'react'
import { api, errMsg } from '../api'
import { PluginDoc } from '../components/Parts'
import type { Catalog, PluginDef } from '../types'
import s from '../App.module.css'
import ui from '../ui.module.css'

export function LibraryPage({ cat, onAdd, onReload, running }: { cat: Catalog; onAdd: (k: string) => void; onReload: () => void; running: boolean }) {
  const [q, setQ] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const [nc, setNc] = useState({ category: 'normalize', file: '', kind: 'column' })
  const [made, setMade] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const match = (p: PluginDef) => !q || (p.name + p.summary + p.how + p.when).toLowerCase().includes(q.toLowerCase())
  const hits = cat.plugins.filter(match).length

  async function create() {
    setErr(null); setMade(null); setBusy(true)
    try { const r = await api.newPlugin(nc.category, nc.file, nc.kind); setMade(r.file); onReload() } catch (e) { setErr(errMsg(e)) }
    setBusy(false)
  }

  return (
    <main className={s.lib}>
      <div className={s.libTop}>
        <label className={`${ui.field} ${s.search}`}><span className={ui.label}>手法を探す</span>
          <input className={ui.input} type="search" placeholder="例: 外れ値、正規分布、リーク" value={q} onChange={(e) => setQ(e.target.value)} /></label>
        <span className={ui.muted} role="status">{hits} / {cat.plugins.length} 件</span>
      </div>
      {cat.errors.length > 0 && (
        <div className={`${ui.note} ${ui.err}`} role="alert"><b>× 読み込めなかった手法が {cat.errors.length} 件あります。ファイルを直して保存すると、自動で読み直します。</b>
          {cat.errors.map((e) => <details key={e.key}><summary>{e.file}</summary><pre className={s.trace}>{e.error}</pre></details>)}</div>
      )}

      {cat.categories.map((c) => {
        const ps = cat.plugins.filter((p) => p.category === c.key && match(p))
        if (!ps.length) return null
        return (
          <section key={c.key} className={s.libCat} style={{ ['--lane' as string]: `var(--c-${c.key})` }}>
            <h2>{c.label}<small>{c.desc}</small></h2>
            <div className={s.libGrid}>
              {ps.map((p) => (
                <article key={p.key} className={s.libCard}>
                  <h3>{p.name}</h3>
                  <PluginDoc p={p} compact={open !== p.key} />
                  {open === p.key && <code className={s.libFile}>{p.file}</code>}
                  <div className={ui.row}>
                    {c.key !== 'load' && <button className={`${ui.btn} ${ui.sm}`} disabled={running} title={running ? '実行中は追加できません' : undefined} onClick={() => onAdd(p.key)}>図に追加</button>}
                    <button className={`${ui.btn} ${ui.sm} ${ui.quiet}`} aria-expanded={open === p.key} onClick={() => setOpen(open === p.key ? null : p.key)}>{open === p.key ? '閉じる' : 'くわしく'}</button>
                  </div>
                </article>
              ))}
            </div>
          </section>
        )
      })}
      {!hits && <div><p>「{q}」に合う手法はありません。</p><button className={ui.btn} onClick={() => setQ('')}>絞り込みをやめる</button></div>}

      <details className={ui.fold}>
        <summary>新しい手法を作る<small>Python のファイルを、ひな形から作ります</small></summary>
        <div className={ui.foldBody}>
          <div className={s.newRow}>
            <label className={ui.field}><span className={ui.label}>分類</span>
              <select className={ui.input} value={nc.category} onChange={(e) => setNc({ ...nc, category: e.target.value })}>
                {cat.categories.filter((c) => c.key !== 'load').map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
              </select></label>
            <label className={ui.field}><span className={ui.label}>ひな形</span>
              <select className={ui.input} value={nc.kind} onChange={(e) => setNc({ ...nc, kind: e.target.value })}>
                <option value="column">列ごとの変換（比較のグラフは自動）</option>
                <option value="plain">自由な処理</option>
              </select></label>
            <label className={ui.field}><span className={ui.label}>ファイル名（半角の英数字と _）</span>
              <input className={ui.input} placeholder="例: sqrt_transform" value={nc.file} onChange={(e) => setNc({ ...nc, file: e.target.value })} /></label>
          </div>
          {err && <div className={`${ui.note} ${ui.err}`} role="alert">× 作れませんでした: {err}</div>}
          {made && <div className={`${ui.note} ${ui.ok}`} role="status">✓ 作りました: {made}{'\n'}エディタで開いて中身を書き換え、保存すると、この一覧に反映されます。</div>}
          <div className={ui.row}>
            <button className={ui.btn} disabled={!nc.file.trim() || busy} onClick={create}>{busy ? '作っています…' : 'ひな形を作る'}</button>
            <button className={`${ui.btn} ${ui.quiet}`} title="backend/plugins/ のファイルを読み直す（ふだんは自動）" onClick={onReload}>手法を読み直す</button>
          </div>
        </div>
      </details>
    </main>
  )
}
