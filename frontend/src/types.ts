export interface ParamSpec {
  name: string
  label: string
  type: 'number' | 'int' | 'bool' | 'select' | 'multiselect' | 'text' | 'path' | 'column' | 'columns' | 'anycolumn' | 'anycolumns'
  default: unknown
  help?: string
  options?: [string, string][]
  min?: number
  max?: number
  step?: number
}

export interface PluginDef {
  key: string
  name: string
  category: string
  summary: string
  how: string
  formula: string
  when: string
  caution: string
  params: ParamSpec[]
  modifies: boolean
  single: boolean
  kind: 'column' | 'plain'
  file: string
  outputs: string[]        // 実行すると結果タブに出るもの（実行前の案内）
  requires: string[]       // 動くために必要なもの（target / features / split / models）
}

/** 実行前の順番の点検結果（/api/validate） */
export interface StepWarning { level: 'error' | 'warn'; message: string }

/** 「データ」タブの表（/api/runs/{id}/table） */
export interface TablePage {
  total: number
  offset: number
  columns: { name: string; role: string }[]
  rows: (string | number)[][]
}

export interface Category { key: string; label: string; desc: string }

export interface Catalog {
  categories: Category[]
  plugins: PluginDef[]
  errors: { key: string; file: string; error: string }[]
  default_recipe: StepConfig[]
}

export interface StepConfig {
  uid: string; key: string; enabled: boolean; params: Record<string, unknown>
  parent?: string | null   // 入力元のステップ（null = つながっていない／読込）。線でつなぐと変わる
  x?: number; y?: number   // 図の上の位置
}

export interface ReportItem {
  type: 'table' | 'hist' | 'hist_pair' | 'box' | 'line' | 'bar' | 'heatmap' | 'points'
  title: string
  group?: string
  key?: string
  [k: string]: unknown
}

export interface Report {
  summary: [string, unknown][]
  notes: string[]
  infos: string[]
  items: ReportItem[]
}

export interface Views {
  samples: string[]
  cols: string[]
  extra: string[]
  target: boolean
  target_name: string
  preds: string[]
  rows: number
  split: boolean
}

export type StepStatus = 'pending' | 'running' | 'done' | 'error' | 'skipped' | 'cancelled' | 'blocked'

export interface StepState extends StepConfig {
  category: string
  status: StepStatus
  progress: number
  message: string
  elapsed: number
  report: Report | null
  error: string | null
  trace: string | null
  cached: boolean
  live: Record<string, ReportItem>
  views_in: Views | null
  views_out: Views | null
}

export interface RunSnapshot {
  id: string
  status: 'running' | 'done' | 'error' | 'cancelled'
  error: string | null
  elapsed: number
  seq: number
  steps: StepState[]
  logs: { t: number; uid: string | null; message: string }[]
}

export interface RunEvent {
  seq: number
  type: 'run' | 'step' | 'progress' | 'log' | 'live' | 'field'
  t: number
  uid?: string
  [k: string]: unknown
}

export interface CompareResult {
  cid: string
  key: string
  name: string
  params: Record<string, unknown>
  report: Report
  elapsed: number
  views_out: Views | null
}

export interface SavedModel {
  file: string; model?: string; label?: string; target?: string; created?: string; features?: number
  steps?: number; transforms?: string[]; rmse?: number | null; r2?: number | null; metrics_on?: string
  size_mb?: number; error?: string
}

export interface PredictResult {
  sample: string; points: number; model: string; output: string; elapsed: number
  rmse?: number; mae?: number; r2?: number | null; value_min: number; value_max: number
}

// ── データセットの組み立て（結果 CSV と STL の対応付け） ──────────
export type StlSource = 'override' | 'rule' | 'default' | 'missing'

export interface DatasetSample {
  name: string
  csv: string                 // データのフォルダからの相対パス
  stl: string | null
  conditions: string | null
  stl_source: StlSource
  cond_source: string
  vars: Record<string, string>   // ルールで使える変数（{parent} {stem} {dir} と正規表現のグループ）
  candidates: { path: string; score: number }[]
}

export interface DatasetPreview {
  root: string
  samples: DatasetSample[]
  warnings: string[]
  counts: Record<StlSource, number>
  stl_files: string[]
  stl_truncated: boolean
  spec_exists: boolean
  overrides_exists: boolean
}
