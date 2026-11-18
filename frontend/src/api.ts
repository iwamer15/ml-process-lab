import type { Catalog, CompareResult, DatasetPreview, PredictResult, RunSnapshot, SavedModel, StepConfig, StepWarning, TablePage } from './types'

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, { headers: { 'Content-Type': 'application/json' }, ...init })
  if (!res.ok) {
    let msg = await res.text()
    try { msg = JSON.parse(msg).detail ?? msg } catch { /* そのまま */ }
    throw new Error(String(msg))
  }
  return res.json()
}
const post = <T,>(path: string, body: unknown) => req<T>(path, { method: 'POST', body: JSON.stringify(body) })

/** 数値の配列（float32）を返す API。エラーはサーバのメッセージをそのまま投げる */
async function binary(path: string): Promise<Float32Array> {
  const res = await fetch(`/api${path}`)
  if (!res.ok) {
    let msg = await res.text()
    try { msg = JSON.parse(msg).detail ?? msg } catch { /* そのまま */ }
    throw new Error(msg)
  }
  return new Float32Array(await res.arrayBuffer())
}

export const api = {
  catalog: () => req<Catalog>('/catalog'),
  reload: () => post<Catalog>('/plugins/reload', {}),
  source: (key: string) => req<{ key: string; file: string; source: string }>(`/plugins/source?key=${encodeURIComponent(key)}`),
  newPlugin: (category: string, file: string, kind: string) =>
    post<{ file: string; key: string }>('/plugins/new', { category, file, kind }),
  datasets: () => req<{ data_dir: string; datasets: { path: string; samples: number }[] }>('/datasets'),
  scan: (root: string) => post<{ root: string; samples: string[]; columns: string[]; conditions: string[] }>('/scan', { root }),
  // データセットの組み立て（STL の個別指定 / dataset.yml のルール）
  datasetPreview: (root: string, spec_text?: string) => post<DatasetPreview>('/dataset/preview', { root, spec_text }),
  datasetSaveOverrides: (root: string, stl: Record<string, string | null>) =>
    post<DatasetPreview>('/dataset/overrides', { root, stl }),
  datasetSpec: (root: string) =>
    req<{ exists: boolean; text: string; template: string }>(`/dataset/spec?root=${encodeURIComponent(root)}`),
  datasetSaveSpec: (root: string, text: string) =>
    req<DatasetPreview>('/dataset/spec', { method: 'PUT', body: JSON.stringify({ root, text }) }),
  // 読み込み前のデータを 3D で確認する（実行しなくても見られる）
  datasetSampleInfo: (root: string, name: string) =>
    req<{ name: string; columns: string[]; points: number; shown: number; has_stl: boolean }>(
      `/dataset/sample?root=${encodeURIComponent(root)}&name=${encodeURIComponent(name)}`),
  /** [x, y, z, 値] × N */
  datasetField: (root: string, name: string, col: string) =>
    binary(`/dataset/field?${new URLSearchParams({ root, name, col })}`),
  /** STL の三角形の頂点 [x, y, z] × 3 × 三角形数 */
  datasetStl: (root: string, name: string) => binary(`/dataset/stl?${new URLSearchParams({ root, name })}`),
  demo: (samples: number, points: number) => post<{ root: string }>('/demo', { samples, points }),
  /** 実行前の順番の点検 */
  validate: (steps: StepConfig[]) => post<Record<string, StepWarning[]>>('/validate', { steps }),
  /** 「データ」タブ: ステップの入力（in）／出力（out）の表を 1 ページ分 */
  table: (id: string, ref: string, which: 'in' | 'out', q: { offset?: number; limit?: number; sample?: string; sort?: string; desc?: boolean }) =>
    req<TablePage>(`/runs/${id}/table?${new URLSearchParams({ ref, which, offset: String(q.offset ?? 0), limit: String(q.limit ?? 100), sample: q.sample ?? '', sort: q.sort ?? '', desc: String(!!q.desc) })}`),
  start: (steps: StepConfig[]) => post<RunSnapshot>('/runs', { steps }),
  snapshot: (id: string) => req<RunSnapshot>(`/runs/${id}`),
  cancel: (id: string) => post<void>(`/runs/${id}/cancel`, {}),
  compare: (id: string, uid: string, key: string, params: Record<string, unknown>) =>
    post<CompareResult>(`/runs/${id}/compare`, { uid, key, params }),
  /** [x, y, z, 値] × N */
  field: async (id: string, ref: string, which: 'in' | 'out', sample: string, col: string) => {
    const q = new URLSearchParams({ ref, which, sample, col })
    const res = await fetch(`/api/runs/${id}/field?${q}`)
    if (!res.ok) {
      let msg = await res.text()
      try { msg = JSON.parse(msg).detail ?? msg } catch { /* そのまま */ }
      throw new Error(msg)
    }
    return new Float32Array(await res.arrayBuffer())
  },
  models: () => req<SavedModel[]>('/models'),
  outputDirs: () => req<{ path: string; label: string }[]>('/output_dirs'),
  /** 予測: sample に root と name を渡すと、データセットの組み立てどおりの STL で予測する */
  predict: (model_file: string, sample: { path?: string; root?: string; name?: string }, out_dir: string) =>
    post<PredictResult>('/predict', { model_file, sample_path: sample.path ?? '', root: sample.root ?? '', name: sample.name ?? '', out_dir }),
  recipes: () => req<{ name: string; steps: StepConfig[] }[]>('/recipes'),
  saveRecipe: (name: string, steps: StepConfig[]) => post<{ name: string }>('/recipes', { name, steps }),
  clearCache: () => req<{ freed_mb: number }>('/cache', { method: 'DELETE' }),
}

export function errMsg(e: unknown) { return e instanceof Error ? e.message : String(e) }
