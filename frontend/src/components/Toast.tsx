/** 画面の下の中央に出す短いお知らせ。「元に戻す」があるときは長めに残す。失敗はここではなく、その場に出す */
import { useEffect } from 'react'
import s from '../App.module.css'

export function Toast({ id, message, onUndo, onClose }: { id: number; message: string; onUndo?: () => void; onClose: () => void }) {
  const keep = !!onUndo
  useEffect(() => {
    const t = setTimeout(onClose, keep ? 10000 : 4000)
    return () => clearTimeout(t)
  }, [id, keep])
  return (
    <div className={s.toast} role="status">
      <span>{message}</span>
      {onUndo && <button onClick={onUndo}>元に戻す</button>}
    </div>
  )
}
