/** 画面全体で使う表示用の定数 */

/** 状態の見せ方。色だけに頼らず、必ず記号と言葉を付ける（tone は ui.module.css の色の名前） */
export interface StatusView { mark: string; label: string; tone: '' | 'ok' | 'info' | 'warn' | 'err' }

/** ステップの状態（サーバの runner.py の状態名に対応） */
export const STATUS: Record<string, StatusView> = {
  none: { mark: '−', label: '未実行', tone: '' },
  pending: { mark: '−', label: '順番待ち', tone: '' },
  running: { mark: '●', label: '実行中', tone: 'info' },
  done: { mark: '✓', label: '完了', tone: 'ok' },
  error: { mark: '×', label: '失敗', tone: 'err' },
  skipped: { mark: '−', label: '使わない', tone: '' },
  cancelled: { mark: '!', label: '中断', tone: 'warn' },
  blocked: { mark: '!', label: '前の失敗で未実行', tone: 'warn' },
}

/** 実行全体の状態 */
export const RUN_STATUS: Record<string, StatusView> = {
  running: { mark: '●', label: '実行中', tone: 'info' },
  done: { mark: '✓', label: '完了', tone: 'ok' },
  error: { mark: '×', label: '失敗した処理があります', tone: 'err' },
  cancelled: { mark: '!', label: '中断しました', tone: 'warn' },
}

/** ステップ詳細のタブ */
export type DetailTab = 'result' | 'data' | '3d' | 'doc' | 'params' | 'compare' | 'code'
export const DETAIL_TABS: [DetailTab, string][] = [
  ['params', '設定'], ['result', '結果'], ['data', 'データ'], ['3d', '3D'], ['compare', '比較'], ['doc', '解説'], ['code', 'コード'],
]

/** これより狭いと、図と設定を 1 つずつ見せる（App.module.css の @media と同じ値） */
export const NARROW = 840

/** 設定の区画の最初の幅。図と設定がおよそ 2 対 1 になるようにする */
export const defaultDrawerWidth = () => Math.round(Math.min(640, Math.max(400, window.innerWidth * 0.34)))

/** お知らせを出す。undo を true にすると「元に戻す」を付ける（構成を変えた直後に呼ぶ） */
export type Notify = (message: string, undo?: boolean) => void
