/**
 * データセットの組み立てパネル（「データ読込」ステップの設定タブに表示）。
 *
 * 結果 CSV と STL の対応付けを、2 つの方法で決める（優先順: 個別指定 → ルール → 同じフォルダ）。
 *   ① 個別指定: 表の STL 欄でサンプルごとに選び「選択を保存」→ dataset_overrides.yml
 *   ② ルール  : 下の dataset.yml を書いて「試す」で結果を確認し「保存」
 * 仕組みは backend/mlab/dataset_spec.py（manager と共通）。
 */
import { useEffect, useMemo, useState } from 'react'
import { api, errMsg } from '../api'
import type { DatasetPreview, StlSource } from '../types'
import s from './DatasetPanel.module.css'

const SOURCE_LABEL: Record<StlSource, string> = {
  override: '個別指定', rule: 'ルール', default: '同じフォルダ', missing: '未設定',
}
const CLEAR = '__clear__'   // 「個別指定を外す」の選択肢

export function DatasetPanel({ root, disabled, onShow3D }: { root: string; disabled: boolean; onShow3D?: (name: string) => void }) {
  const [data, setData] = useState<DatasetPreview | null>(null)
  const [pending, setPending] = useState<Record<string, string | null>>({})   // 未保存の個別指定
  const [onlyMissing, setOnlyMissing] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  // ルール（dataset.yml）
  const [ruleOpen, setRuleOpen] = useState(false)
  const [ruleText, setRuleText] = useState('')
  const [ruleSaved, setRuleSaved] = useState('')
  const [template, setTemplate] = useState('')
  const [trial, setTrial] = useState(false)   // 保存前のルールで試している最中か

  async function load() {
    if (!root) return
    setBusy('読み込み中…'); setErr(null)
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
    setBusy('保存中…'); setErr(null)
    try { setData(await api.datasetSaveOverrides(root, pending)); setPending({}) } catch (e) { setErr(errMsg(e)) }
    setBusy(null)
  }
  async function tryRule() {
    setBusy('ルールを試しています…'); setErr(null)
    try { setData(await api.datasetPreview(root, ruleText)); setTrial(true) } catch (e) { setErr(errMsg(e)) }
    setBusy(null)
  }
  async function saveRule() {
    setBusy('ルールを保存中…'); setErr(null)
    try { setData(await api.datasetSaveSpec(root, ruleText)); setRuleSaved(ruleText); setTrial(false) } catch (e) { setErr(errMsg(e)) }
    setBusy(null)
  }

  if (!root) return null
  return (
    <div className={s.panel}>
      <div className={s.head}>
        <h3>データセットの組み立て</h3>
        {data && (
          <div className={s.counts}>
            <span>{data.samples.length} サンプル</span>
            {(['override', 'rule', 'default', 'missing'] as StlSource[]).map((k) => data.counts[k] > 0 && (
              <span key={k} className={`${s.badge} ${s['src_' + k]}`}>{SOURCE_LABEL[k]} {data.counts[k]}</span>
            ))}
          </div>
        )}
        <button className={s.btnSm} onClick={load} disabled={!!busy}>再読み込み</button>
      </div>
      <p className={s.hint}>
        STL は「① 表で個別に選んだもの → ② ルール（dataset.yml）→ 結果 CSV と同じフォルダ」の順で決まります。
        結果 CSV と STL が別の階層にある場合は、どちらかの方法で対応付けてください。
      </p>
      {trial && <div className={s.trial}>保存前のルールで試した結果を表示しています。よければ下の「保存」を押してください。</div>}
      {err && <div className={s.error}>{err}</div>}
      {data?.warnings.map((w) => <div key={w} className={s.warn}>⚠ {w}</div>)}

      {data && data.samples.length > 0 && (
        <>
          <div className={s.tools}>
            <label><input type="checkbox" checked={onlyMissing} onChange={(e) => setOnlyMissing(e.target.checked)} /> 未設定だけ表示</label>
            <span className={s.hint}>STL の選択肢は、名前の近い候補 → フォルダより下のすべての STL（{data.stl_files.length}{data.stl_truncated ? '件以上' : '件'}）</span>
            <button className={s.btn} disabled={!changed || !!busy || disabled || trial} onClick={saveOverrides}>
              選択を保存{changed ? `（${changed}件）` : ''}
            </button>
          </div>
          <div className={s.tableWrap}>
            <table className={s.table}>
              <thead><tr><th>サンプル</th><th>結果 CSV</th><th>STL</th><th>決まり方</th><th>鋳造条件</th><th></th></tr></thead>
              <tbody>
                {rows.map((x) => {
                  const p = x.name in pending ? pending[x.name] : undefined
                  const value = p === undefined ? (x.stl ?? '') : p === null ? CLEAR : p
                  return (
                    <tr key={x.name} className={p !== undefined ? s.changed : ''}>
                      <td className={s.name} title={Object.entries(x.vars).map(([k, v]) => `{${k}} = ${v}`).join('\n')}>{x.name}</td>
                      <td className={s.path}>{x.csv}</td>
                      <td>
                        <select className={s.select} value={value} disabled={disabled || trial}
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
                      <td><span className={`${s.badge} ${s['src_' + (p !== undefined ? 'override' : x.stl_source)]}`}>
                        {p !== undefined ? '個別指定（未保存）' : SOURCE_LABEL[x.stl_source]}</span></td>
                      <td className={s.path}>{x.conditions ?? '—'}</td>
                      <td>{onShow3D && <button className={s.btnSm} title="CSV の値と STL を 3D で確認" onClick={() => onShow3D(x.name)}>3D</button>}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
      {data && data.samples.length === 0 && <div className={s.warn}>結果 CSV が見つかりません。フォルダか、ルールの results.pattern を確認してください。</div>}

      <details className={s.rule} open={ruleOpen} onToggle={(e) => setRuleOpen((e.target as HTMLDetailsElement).open)}>
        <summary>② ルールで決める（dataset.yml）{data?.spec_exists ? '— 保存済み' : '— 未作成（ひな形を表示中）'}</summary>
        <p className={s.hint}>
          「STL は cad フォルダの 〇〇.stl」のような決まりを書きます。サンプル名にマウスを乗せると、ルールに使える変数（{'{parent}'} {'{stem}'} {'{dir}'} など）の値が見られます。
        </p>
        <textarea className={s.editor} spellCheck={false} value={ruleText} disabled={disabled}
          onChange={(e) => setRuleText(e.target.value)} rows={18} />
        <div className={s.tools}>
          <button className={s.btnSm} disabled={!!busy || disabled} onClick={tryRule}>試す（保存しない）</button>
          <button className={s.btn} disabled={!!busy || disabled || ruleText === ruleSaved} onClick={saveRule}>保存</button>
          <button className={s.btnSm} disabled={!!busy || disabled} onClick={() => setRuleText(template)}>ひな形に戻す</button>
          {trial && <button className={s.btnSm} onClick={load}>試すのをやめる</button>}
          {busy && <span className={s.hint}>{busy}</span>}
        </div>
      </details>
    </div>
  )
}
