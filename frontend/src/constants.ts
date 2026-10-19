/** 画面全体で使う表示用の定数 */

/** ステップの状態の表示名（サーバの runner.py の状態名に対応） */
export const STATUS_LABEL: Record<string, string> = {
  pending: '待機', running: '実行中', done: '完了', error: 'エラー', skipped: 'OFF', cancelled: '中断', blocked: '未実行',
}

/** 実行全体の状態の表示名 */
export const RUN_STATUS_LABEL: Record<string, string> = {
  running: '実行中', done: '完了', error: 'エラーで停止', cancelled: '中断',
}

/** ステップ詳細のタブ */
export type DetailTab = 'result' | '3d' | 'doc' | 'params' | 'compare' | 'code'
export const DETAIL_TABS: [DetailTab, string][] = [
  ['result', '結果'], ['3d', '3D'], ['doc', '解説'], ['params', '設定'], ['compare', '比較'], ['code', 'コード'],
]
