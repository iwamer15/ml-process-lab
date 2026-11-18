/**
 * 手法ライブラリ: 収録している手法（プラグイン）の一覧と解説、新しい手法のひな形作成。
 * 一覧は backend/plugins/ のファイルから作られる（ファイルを足す・直すと自動で反映）。
 */
import { useState } from 'react'
import { api, errMsg } from '../api'
import { PluginDoc } from '../components/Parts'
import type { Catalog, PluginDef } from '../types'
import s from '../App.module.css'

export function LibraryPage({ cat, onAdd, onReload }: { cat: Catalog; onAdd: (k: string) => void; onReload: () => void }) {
  const [q, setQ] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const [nc, setNc] = useState({ category: 'normalize', file: '', kind: 'column' })
  const [made, setMade] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const match = (p: PluginDef) => !q || (p.name + p.summary + p.how + p.when).toLowerCase().includes(q.toLowerCase())
  return (
    <div className={s.lib}>
      <div className={s.libTop}>
        <input className={s.search} placeholder="手法を検索（例: 外れ値、正規分布、リーク）" value={q} onChange={(e) => setQ(e.target.value)} />
        <span className={s.muted}>プラグインは <code>backend/plugins/&lt;分類&gt;/*.py</code>。ファイルを足す・直すと自動で反映されます。</span>
      </div>
      {cat.errors.length > 0 && (
        <div className={s.errPanel}><b>読み込みに失敗したプラグイン</b>
          {cat.errors.map((e) => <details key={e.key}><summary>{e.file}</summary><pre>{e.error}</pre></details>)}
          <button className={s.btn} onClick={onReload}>読み直す</button></div>
      )}
      <section className={s.newBox}>
        <b>新しい手法を作る</b>
        <span className={s.muted}>ひな形からファイルを作ります。中身を書き換えて保存すると、この一覧と「＋追加」に出ます。</span>
        <div className={s.rowInline}>
          <select value={nc.category} onChange={(e) => setNc({ ...nc, category: e.target.value })}>
            {cat.categories.filter((c) => c.key !== 'load').map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
          </select>
          <select value={nc.kind} onChange={(e) => setNc({ ...nc, kind: e.target.value })}>
            <option value="column">列ごとの変換（fit / transform を書くだけ）</option>
            <option value="plain">自由な処理（run を書く）</option>
          </select>
          <input placeholder="ファイル名（例: sqrt_transform）" value={nc.file} onChange={(e) => setNc({ ...nc, file: e.target.value })} />
          <button className={s.btn} onClick={async () => {
            setErr(null); setMade(null)
            try { const r = await api.newPlugin(nc.category, nc.file, nc.kind); setMade(r.file); onReload() } catch (e) { setErr(errMsg(e)) }
          }}>作成</button>
        </div>
        {made && <div className={s.okBox}>作成しました: <code>{made}</code>（エディタで開いて編集してください）</div>}
        {err && <div className={s.errText}>{err}</div>}
      </section>
      {cat.categories.map((c) => {
        const ps = cat.plugins.filter((p) => p.category === c.key && match(p))
        if (!ps.length) return null
        return (
          <section key={c.key} className={s.libCat} style={{ ['--lane' as string]: `var(--c-${c.key})` }}>
            <h3>{c.label}<small>{c.desc}</small></h3>
            <div className={s.libGrid}>
              {ps.map((p) => (
                <article key={p.key} className={s.libCard}>
                  <header><b>{p.name}</b><code>{p.file}</code></header>
                  <PluginDoc p={p} compact={open !== p.key} />
                  <div className={s.rowInline}>
                    <button className={s.btnSm} onClick={() => setOpen(open === p.key ? null : p.key)}>{open === p.key ? '閉じる' : 'くわしく'}</button>
                    {c.key !== 'load' && <button className={s.btnSm} onClick={() => onAdd(p.key)}>パイプラインに追加</button>}
                  </div>
                </article>
              ))}
            </div>
          </section>
        )
      })}
    </div>
  )
}
