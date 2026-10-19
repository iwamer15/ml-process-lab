/**
 * 実行の状態を WebSocket で受け取り続けるフック。
 * サーバは出来事（開始・進捗・ログ・途中経過・完了）を順に送ってくるので、それを状態に反映する。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from './api'
import type { RunEvent, RunSnapshot } from './types'

export interface LiveField { fid: string; version: number; name: string; sample: string }

export function useRun() {
  const [run, setRun] = useState<RunSnapshot | null>(null)
  const [liveFields, setLiveFields] = useState<Record<string, LiveField>>({})
  const wsRef = useRef<WebSocket | null>(null)

  const apply = useCallback((events: RunEvent[]) => {
    setRun((r) => {
      if (!r) return r
      const steps = r.steps.map((s) => ({ ...s, live: { ...s.live } }))
      const byUid = new Map(steps.map((s) => [s.uid, s]))
      let logs = r.logs
      let status = r.status
      for (const ev of events) {
        const s = ev.uid ? byUid.get(ev.uid) : undefined
        if (ev.type === 'step' && s) {
          s.status = ev.status as typeof s.status
          if (ev.status === 'running') { s.progress = 0; s.message = ''; s.live = {} }
          if (ev.error) s.error = String(ev.error)
        } else if (ev.type === 'progress' && s) {
          s.progress = Number(ev.progress); s.message = String(ev.message ?? '')
        } else if (ev.type === 'log') {
          logs = [...logs.slice(-300), { t: ev.t, uid: ev.uid ?? null, message: String(ev.message) }]
        } else if (ev.type === 'live' && s) {
          const item = ev.item as { key: string }
          s.live[item.key] = ev.item as never
        } else if (ev.type === 'run') {
          status = ev.status as typeof status
        }
      }
      return { ...r, steps, logs, status, seq: events[events.length - 1]?.seq + 1 || r.seq }
    })
    const fields = events.filter((e) => e.type === 'field')
    if (fields.length) {
      setLiveFields((m) => {
        const o = { ...m }
        for (const e of fields) o[String(e.uid)] = { fid: String(e.fid), version: Number(e.version), name: String(e.name), sample: String(e.sample) }
        return o
      })
    }
  }, [])

  const connect = useCallback((id: string, since: number) => {
    wsRef.current?.close()
    const proto = location.protocol === 'https:' ? 'wss' : 'ws'
    const ws = new WebSocket(`${proto}://${location.host}/ws/runs/${id}?since=${since}`)
    wsRef.current = ws
    ws.onmessage = (m) => {
      const d = JSON.parse(m.data)
      if (d.events) apply(d.events)
      if (d.snapshot) setRun(d.snapshot)     // 完了時は全体を受け取り直す（レポート込み）
    }
    ws.onerror = () => { /* 終了時は onclose で処理 */ }
  }, [apply])

  useEffect(() => () => wsRef.current?.close(), [])

  const start = useCallback(async (steps: Parameters<typeof api.start>[0]) => {
    const snap = await api.start(steps)
    setRun(snap)
    setLiveFields({})
    connect(snap.id, snap.seq)
    return snap
  }, [connect])

  // ステップが完了したら、そのステップのレポートを取りに行く（イベントには載せていないため）
  const lastDone = useRef<string>('')
  useEffect(() => {
    if (!run) return
    const sig = run.steps.filter((s) => s.status === 'done' && !s.report).map((s) => s.uid).join(',')
    if (sig && sig !== lastDone.current) {
      lastDone.current = sig
      api.snapshot(run.id).then((snap) => setRun((r) => {
        if (!r || r.id !== snap.id) return r
        const fresh = new Map(snap.steps.map((s) => [s.uid, s]))
        return { ...r, steps: r.steps.map((s) => (s.status === 'done' && fresh.get(s.uid)?.report ? { ...s, ...fresh.get(s.uid)!, live: { ...s.live, ...fresh.get(s.uid)!.live } } : s)) }
      })).catch(() => {})
    }
  }, [run])

  return { run, liveFields, start, setRun }
}
