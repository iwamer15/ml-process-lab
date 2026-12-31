/**
 * データセットの組み立てパネル（「データ読込」ステップの設定タブに表示）。
 *
 * 結果 CSV と STL の対応付けを、2 つの方法で決める（優先順: 個別指定 → ルール → 同じフォルダ）。
 *   ① 個別指定: 「サンプルごとの STL」の表で選び「保存する」→ dataset_overrides.yml
 *   ② ルール  : 「ルールで決める」で dataset.yml を書き、「試す」で結果を確認して「ルールを保存」
 * どちらも、STL がすべて決まっていれば触らなくてよいので折りたたむ。決まっていないものがあれば表を開いて見せる。
 * 仕組みは backend/mlab/dataset_spec.py（manager と共通）。
 */
import { useEffect, useMemo, useState } from 'react'
import { api, errMsg } from '../api'
import type { DatasetPreview, StlSource } from '../types'
import ui from '../ui.module.css'
import s from './DatasetPanel.module.css'

const SOURCE_LABEL: Record<StlSource, string> = {
  override: '個別指定', rule: 'ルール', default: '同じフォルダ', missing: '未設定',
}
const TONE: Record<StlSource, string> = { override: ui.info, rule: ui.info, default: '', missing: ui.warn }
const CLEAR = '__clear__'   // 「個別指定を外す」の選択肢

export function DatasetPanel({ root, disabled, onShow3D }: { root: string; disabled: boolean; onShow3D?: (name: string) => void }) {
  const [data, setData] = useState<DatasetPreview | null>(null)
  const [pending, setPending] = useState<Record<string, string | null>>({})   // 未保存の個別指定
  const [onlyMissing, setOnlyMissing] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  // ルール（dataset.yml）
  const [ruleOpen, setRuleOpen] = useState(false)
  const [tableOpen, setTableOpen] = useState<boolean | null>(null)   // null = 自分では開閉していない
  const [ruleText, setRuleText] = useState('')
  const [ruleSaved, setRuleSaved] = useState('')
  const [template, setTemplate] = useState('')
  const [trial, setTrial] = useState(false)   // 保存前のルールで試している最中か

  async function load() {
    if (!root) { setData(null); return }
    setBusy('読み込んでいます…'); setErr(null)
    try {
      const [p, spec] = await Promise.all([api.datasetPreview(root), api.datasetSpec(root)])
      setData(p); setPending({}); setTrial(false)
      setRuleText(spec.text); setRuleSaved(spec.exists ? spec.text : ''); setTemplate(spec.template)
    } catch (e) { setData(null); setErr(errMsg(e)) }
    setBusy(null)
  }
  // フォルダ名を打っている途中で毎回問い合わせないよう、入力が止まってから読む
  useEffect(() => {
    const t = setTimeout(load, 500)
    return () => clearTimeout(t)
  }, [root])

  const rows = useMemo(() => (data?.samples ?? []).filter((x) => !onlyMissing || x.stl_source === 'missing'), [data, onlyMissing])
  const changed = Object.keys(pending).length

  async function saveOverrides() {
    setBusy('保存しています…'); setErr(null)
    try { setData(await api.datasetSaveOverrides(root, pending)); setPending({}) } catch (e) { setErr(errMsg(e)) }
    setBusy(null)
  }
  async function tryRule() {
    setBusy('ルールを試しています…'); setErr(null)
    try { setData(await api.datasetPreview(root, ruleText)); setTrial(true) } catch (e) { setErr(errMsg(e)) }
    setBusy(null)
  }
  async function saveRule() {
    setBusy('ルールを保存しています…'); setErr(null)
    try { setData(await api.datasetSaveSpec(root, ruleText)); setRuleSaved(ruleText); setTrial(false) } catch (e) { setErr(errMsg(e)) }
    setBusy(null)
  }

  if (!root) return <div className={`${ui.note} ${ui.warn}`}>! データのフォルダを入れてください。練習なら、下の「デモデータ」で作れます。</div>
  const missing = data?.counts.missing ?? 0
  return (
    <section className={ui.stackS}>
      <div className={s.head}>
        <h3>データセットの組み立て</h3>
        <button className={`${ui.btn} ${ui.sm} ${ui.quiet}`} onClick={load} disabled={!!busy}>読み直す</button>
        {busy && <span className={ui.muted} role="status">{busy}</span>}
      </div>
      {err && <div className={`${ui.note} ${ui.err}`} role="alert">× {err}</div>}
      {data && data.samples.length > 0 && (missing
        ? <div className={`${ui.note} ${ui.warn}`}>! {data.samples.length} サンプルのうち {missing} 件は、STL が決まっていません。表で選ぶか、ルールで決めてください。</div>
        : <p>✓ {data.samples.length} サンプル。STL はすべて決まっています。</p>)}
      {data && data.samples.length === 0 && <div className={`${ui.note} ${ui.warn}`}>! 結果の CSV が見つかりません。フォルダか、ルールの results.pattern を確かめてください。</div>}
      {data?.warnings.map((w) => <div key={w} className={`${ui.note} ${ui.warn}`}>! {w}</div>)}

      {data && data.samples.length > 0 && (
        <details className={ui.fold} open={tableOpen ?? (missing > 0 || trial)} onToggle={(e) => { const v = (e.target as HTMLDetailsElement).open; if (v !== (tableOpen ?? (missing > 0 || trial))) setTableOpen(v) }}>
          <summary>サンプルごとの STL<small>{(['override', 'rule', 'default', 'missing'] as StlSource[]).filter((k) => data.counts[k] > 0).map((k) => `${SOURCE_LABEL[k]} ${data.counts[k]}`).join('・')}</small></summary>
          <div className={ui.foldBody}>
            {trial && <div className={`${ui.note} ${ui.info}`}>保存していないルールで試した結果です。よければ、下の「ルールを保存」を押してください。</div>}
            <div className={s.tools}>
              <label className={ui.inline}><input type="checkbox" checked={onlyMissing} onChange={(e) => setOnlyMissing(e.target.checked)} />未設定だけ</label>
              {changed > 0 && !trial && <>
                <button className={ui.btn} disabled={!!busy || disabled} onClick={saveOverrides}>{changed} 件を保存する</button>
                <button className={`${ui.btn} ${ui.quiet}`} disabled={!!busy} onClick={() => setPending({})}>選び直す</button>
              </>}
            </div>
            <div className={`${ui.scroll} ${s.tableWrap}`}>
              <table className={ui.table}>
              <thead><tr><th>サンプル</th><th>STL</th><th>決まり方</th><th>確認</th><th>結果 CSV</th><th>鋳造条件</th></tr></thead>
              <tbody>
                {rows.map((x) => {
                  const p = x.name in pending ? pending[x.name] : undefined
                  const value = p === undefined ? (x.stl ?? '') : p === null ? CLEAR : p
                  return (
                    <tr key={x.name} className={p !== undefined ? s.changed : ''}>
                      <td title={Object.entries(x.vars).map(([k, v]) => `{${k}} = ${v}`).join('\n')}><b>{x.name}</b></td>
                      <td>
                        <select className={`${ui.input} ${s.select}`} aria-label={`${x.name} の STL`} value={value} disabled={disabled || trial}
                          onChange={(e) => {
                            const v = e.target.value
                            setPending((m) => {
                              const o = { ...m }
                              if (v === (x.stl ?? '')) delete o[x.name]
                              else o[x.name] = v === CLEAR || v === '' ? null : v
                              return o
                            })
                          }}>
                          <option value="">（未設定）</option>
                          {x.stl_source === 'override' && <option value={CLEAR}>個別指定を外す（ルール・同じフォルダに戻す）</option>}
                          {x.stl && <option value={x.stl}>{x.stl}（現在）</option>}
                          <optgroup label="名前の近い候補">
                            {x.candidates.filter((c) => c.path !== x.stl).map((c) => (
                              <option key={c.path} value={c.path}>{c.path}（一致度 {c.score.toFixed(2)}）</option>
                            ))}
                          </optgroup>
                          <optgroup label="すべての STL">
                            {data.stl_files.filter((f) => f !== x.stl).map((f) => <option key={f} value={f}>{f}</option>)}
                          </optgroup>
                        </select>
                      </td>
                      <td><span className={`${ui.badge} ${p !== undefined ? ui.warn : TONE[x.stl_source]}`}>
                        {p !== undefined ? '! 未保存' : (x.stl_source === 'missing' ? '! ' : '') + SOURCE_LABEL[x.stl_source]}</span></td>
                      <td>{onShow3D && <button className={`${ui.btn} ${ui.sm}`} title="CSV の値と STL を 3D で確かめる" onClick={() => onShow3D(x.name)}>3D</button>}</td>
                      <td className={s.path}>{x.csv}</td>
                      <td className={s.path}>{x.conditions ?? '—'}</td>
                    </tr>
                  )
                })}
              </tbody>
              </table>
            </div>
            <p className={ui.muted}>選べる STL は、フォルダより下の {data.stl_files.length} 件{data.stl_truncated ? '以上' : ''}です。名前の近いものが上に出ます。</p>
          </div>
        </details>
      )}

      <details className={ui.fold} open={ruleOpen} onToggle={(e) => setRuleOpen((e.target as HTMLDetailsElement).open)}>
        <summary>ルールで決める<small>dataset.yml・{data?.spec_exists ? '保存済み' : 'まだありません'}</small></summary>
        <div className={ui.foldBody}>
          <p>「STL は cad フォルダの 〇〇.stl」のような決まりを書きます。表で選んだものが先に使われ、どちらもなければ CSV と同じフォルダの STL を使います。</p>
          <textarea className={`${ui.input} ${s.editor}`} aria-label="dataset.yml" spellCheck={false} value={ruleText} disabled={disabled}
            onChange={(e) => setRuleText(e.target.value)} rows={18} />
          <p className={ui.muted}>使える変数（{'{parent}'} {'{stem}'} {'{dir}'} など）の値は、上の表のサンプル名にマウスを乗せると見られます。</p>
          <div className={s.tools}>
            <button className={ui.btn} disabled={!!busy || disabled} onClick={tryRule}>試す（保存しない）</button>
            <button className={ui.btn} disabled={!!busy || disabled || ruleText === ruleSaved} onClick={saveRule}>ルールを保存</button>
            {trial && <button className={`${ui.btn} ${ui.quiet}`} onClick={load}>試すのをやめる</button>}
            <button className={`${ui.btn} ${ui.quiet}`} disabled={!!busy || disabled || ruleText === template} onClick={() => setRuleText(template)}>ひな形に戻す</button>
          </div>
        </div>
      </details>
    </section>
  )
}
