/** 左の流れ図に並ぶ 1 ステップのカード（状態・時間・変更の有無・ON/OFF・並べ替え） */
import { STATUS_LABEL } from '../../constants'
import type { PluginDef, StepConfig, StepState } from '../../types'
import s from '../../App.module.css'

interface Props {
  cfg: StepConfig
  def?: PluginDef
  st?: StepState           // 実行中・実行後の状態（未実行なら無し）
  selected: boolean
  dirty: boolean           // 前回の実行から設定が変わったか
  running: boolean         // 実行中は編集できない
  onSelect: () => void
  onToggle: (enabled: boolean) => void
  onMove: (dir: -1 | 1) => void
  onRemove: () => void
}

export function StepCard({ cfg, def, st, selected, dirty, running, onSelect, onToggle, onMove, onRemove }: Props) {
  const status = !cfg.enabled ? 'skipped' : st?.status ?? 'none'
  return (
    <div className={`${s.card} ${selected ? s.cardSel : ''} ${!cfg.enabled ? s.cardOff : ''}`} onClick={onSelect}>
      <span className={`${s.dot} ${s['st_' + status] ?? ''}`} />
      <div className={s.cardBody}>
        <div className={s.cardTitle}>{def?.name ?? cfg.key}</div>
        <div className={s.cardMeta}>
          {st && cfg.enabled && st.status !== 'pending' && <span>{STATUS_LABEL[st.status]}</span>}
          {st?.cached && st.status === 'done' && <span className={s.cached}>キャッシュ</span>}
          {st && st.elapsed > 0 && <span>{st.elapsed.toFixed(1)} 秒</span>}
          {dirty && <span className={s.dirty}>変更あり</span>}
        </div>
        {st?.status === 'running' && <>
          <div className={s.cardProg}><i style={{ width: `${st.progress * 100}%` }} /></div>
          <div className={s.cardMsg}>{st.message}</div>
        </>}
      </div>
      {/* 読込は必ず 1 つ必要なので、外したり動かしたりできない */}
      {def?.category !== 'load' && (
        <div className={s.cardOps} onClick={(e) => e.stopPropagation()}>
          <input type="checkbox" checked={cfg.enabled} disabled={running} onChange={(e) => onToggle(e.target.checked)} title="ON/OFF" />
          <button disabled={running} onClick={() => onMove(-1)} title="上へ">↑</button>
          <button disabled={running} onClick={() => onMove(1)} title="下へ">↓</button>
          <button disabled={running} onClick={onRemove} title="外す">×</button>
        </div>
      )}
    </div>
  )
}
