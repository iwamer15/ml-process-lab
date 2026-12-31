/** レシピ（今のパイプラインの構成）に名前を付けて保存するダイアログ。同じ名前があるときは、上書きになることを先に示す */
import { useEffect, useRef, useState } from 'react'
import { errMsg } from '../api'
import s from '../App.module.css'
import ui from '../ui.module.css'

export function SaveRecipeDialog({ names, onSave, onClose }: { names: string[]; onSave: (name: string) => Promise<void>; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { ref.current?.showModal() }, [])
  const clean = name.replace(/[\\/:*?"<>|]+/g, '_').trim()   // サーバがファイル名にするときと同じ置き換え
  const exists = names.includes(clean)
  return (
    <dialog ref={ref} className={s.dialog} aria-labelledby="save-title" onClose={onClose}>
      <form className={ui.stack} onSubmit={async (e) => {
        e.preventDefault()
        if (!clean || busy) return
        setBusy(true); setErr(null)
        try { await onSave(clean); ref.current?.close() } catch (x) { setErr(errMsg(x)); setBusy(false) }
      }}>
        <h2 id="save-title" className={ui.section}>レシピを保存</h2>
        <p>今の処理のつながりと設定に名前を付けて保存します。あとで「レシピを開く」から呼び出せます。</p>
        <label className={ui.field}>
          <span className={ui.label}>名前</span>
          <input className={ui.input} autoFocus value={name} onChange={(e) => setName(e.target.value)} />
          <span className={ui.muted}>例: 標準化Zスコア</span>
        </label>
        {exists && <div className={`${ui.note} ${ui.warn}`}>! 「{clean}」は既にあります。保存すると、前の内容は残りません。</div>}
        {err && <div className={`${ui.note} ${ui.err}`} role="alert">× 保存できませんでした: {err}</div>}
        <div className={s.dialogEnd}>
          <button type="button" className={ui.btn} onClick={() => ref.current?.close()}>やめる</button>
          <button className={`${ui.btn} ${ui.primary}`} disabled={!clean || busy}>{busy ? '保存中…' : exists ? '上書き保存する' : '保存する'}</button>
        </div>
      </form>
    </dialog>
  )
}
