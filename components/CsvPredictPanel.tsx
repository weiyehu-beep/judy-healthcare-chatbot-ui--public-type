"use client";

import { useMemo, useState } from "react";

/* ---------- Types ---------- */
export type CsvItem = {
  key: string;                 // 文件名
  rows: string[][];            // 预览行
  selected?: boolean;
  kind: "labs" | "clinical";
  file?: File;                 // 原始文件（优先使用）
};

/* ---------- 小工具：CSV 解析 / 拼回 ---------- */
function parseCsv(text: string, maxRows = 5, delim: RegExp = /,|;|\t/) {
  // 简单行切分 + 多分隔符支持；真实生产可换成 PapaParse
  const lines = text.replace(/\r/g, "").split("\n").filter(Boolean);
  const out: string[][] = [];
  for (let i = 0; i < lines.length && out.length < maxRows; i++) {
    out.push(lines[i].split(delim));
  }
  return out;
}
function rowsToCsv(rows: string[][]): string {
  return rows
    .map(r =>
      r.map(c => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(",")
    )
    .join("\n");
}

/* ---------- 方案B：自动规范化表头 ---------- */
const HEADER_MAP: Record<string, string> = {
  // 拼写/大小写/下划线变种 → 标准名
  "bal_cfu_ml": "BAL_cfu_ml",
  "psb_cfu_ml": "PSB_cfu_ml",
  "eta_cfu_ml": "ETA_cfu_ml",
  "lung_tissue_cfu_g": "Lung_tissue_cfu_g",
  "Lunng_tissue_cfu_g": "Lung_tissue_cfu_g", // 你后端报错里的拼写
  "bal_semiq_meets_thresh": "BAL_semiq_meets_thresh",
  "psb_semiq_meets_thresh": "PSB_semiq_meets_thresh",
  "eta_semiq_meets_thresh": "ETA_semiq_meets_thresh",
  "bal_intracellular_bacteria_pct": "BAL_intracellular_bacteria_pct",
  "histopath_abscess_or_pmn": "histopath_abscess_or_pmn",
  "histopath_fungal_invasion": "histopath_fungal_invasion",
  "organism_identified_blood": "organism_identified_blood",
  "organism_identified_pleural": "organism_identified_pleural",
  "resp_pathogen_detected_non_culture": "resp_pathogen_detected_non_culture",
  "paired_serology_fourfold_rise": "paired_serology_fourfold_rise",
  "legionella_urinary_antigen_pos": "legionella_urinary_antigen_pos",
};

function normalizeHeader(h: string) {
  const trimmed = h.replace(/^\ufeff/, "").trim(); // 去 BOM + 两端空白
  const key = trimmed.replace(/\s+/g, "_");        // 空格转下划线
  return HEADER_MAP[key] || trimmed;
}

// 将 CSV 文本首行表头替换为规范版本（支持 , ; \t）
function rewriteCsvHeader(text: string): string {
  const lines = text.replace(/\r/g, "").split("\n");
  if (!lines.length) return text;
  const delim = /,|;|\t/;
  const header = lines[0].split(delim);
  const fixed = header.map(normalizeHeader);
  lines[0] = fixed.join(",");
  return lines.join("\n");
}

/* ---------- 向 API 发送 ---------- */
async function sendCsvToApi(
  apiPath: "/api/predict/labs" | "/api/predict/clinical",
  item: CsvItem
) {
  // 读取文本
  let rawText: string;
  if (item.file instanceof File) {
    rawText = await item.file.text();
  } else if (item.rows?.length) {
    rawText = rowsToCsv(item.rows);
  } else {
    throw new Error("No CSV to send.");
  }

  // 1) 规范化表头（去 BOM、修正拼写/大小写/空格）
  const fixedHeaderText = rewriteCsvHeader(rawText);

  // 2) 自动尝试 3 种分隔符：逗号 → 分号 → 制表符
  const delimiters = [",", ";", "\t"];
  let lastErr: any = null;

  for (const delim of delimiters) {
    try {
      // 把第一行已经修正过的 header 用指定分隔符重写；正文也统一替换为该分隔符
      const lines = fixedHeaderText.replace(/\r/g, "").split("\n");
      if (!lines.length) throw new Error("Empty CSV");

      const headerCells = lines[0].split(/,|;|\t/).map((h) => h); // 已修正过，无需再 normalize
      lines[0] = headerCells.join(delim);

      // 正文部分：把常见三种分隔符都替换为当前分隔符（避免混用）
      for (let i = 1; i < lines.length; i++) {
        // 温和替换：仅当该行不是纯空时才替换
        if (lines[i].trim()) {
          lines[i] = lines[i].split(/,|;|\t/).join(delim);
        }
      }

      const finalText = lines.join("\n");
      const blob = new Blob([finalText], { type: "text/csv" });

      const fd = new FormData();
      const fname =
        (item.file as any)?.name || `${item.key || "input"}.csv`;
      fd.append("file", blob, fname);

      const res = await fetch(apiPath, { method: "POST", body: fd }); // 不要手动设 Content-Type
      const text = await res.text();

      // 如果后端返回 JSON，解析看看是否还是 "Missing fields"
      let json: any;
      try {
        json = JSON.parse(text);
      } catch {
        // 不是 JSON，就直接认为本次成功（有些后端返回纯文本）
        if (!res.ok) throw new Error(text);
        return { raw: text };
      }

      // 正常：不是缺列的报错，直接返回
      const missMsg =
        typeof json?.error === "string"
          ? json.error
          : Array.isArray(json?.error)
          ? json.error.join(" ")
          : "";

      if (!/Missing fields/i.test(missMsg)) {
        if (!res.ok) throw new Error(typeof json === "string" ? json : JSON.stringify(json));
        return json;
      }

      // 还是缺列 → 试下一个分隔符
      lastErr = json;
      // eslint-disable-next-line no-console
      console.warn(`[auto-delim] still missing fields with "${delim}"`);
    } catch (e) {
      lastErr = e;
      // eslint-disable-next-line no-console
      console.warn(`[auto-delim] try "${delim}" failed:`, e);
    }
  }

  // 三种分隔符都失败了
  throw new Error(
    typeof lastErr === "string"
      ? lastErr
      : lastErr?.message || JSON.stringify(lastErr)
  );
}


/* ---------- 组件 ---------- */
export default function CsvPredictPanel({
  title,
  kind,
}: {
  title: string;
  kind: "labs" | "clinical";
}) {
  const [items, setItems] = useState<CsvItem[]>([]);
  const [results, setResults] = useState<Record<string, any>>({});

  const apiPath: "/api/predict/labs" | "/api/predict/clinical" =
    kind === "labs" ? "/api/predict/labs" : "/api/predict/clinical";

  async function onPickFiles(
    e: React.ChangeEvent<HTMLInputElement>
  ) {
    const files = Array.from(e.target.files || []);
    const list: CsvItem[] = [];

    for (const f of files) {
      const text = await f.text();
      list.push({
        key: f.name,
        rows: parseCsv(text, 5),
        selected: true,
        kind,
        file: f, // 保存原始 File（Predict 时优先用）
      });
    }
    setItems((prev) => [...prev, ...list]);
    e.target.value = ""; // 允许重复选择同名文件
  }

  function setSelectedAll(v: boolean) {
    setItems((prev) => prev.map((it) => ({ ...it, selected: v })));
  }
  function clearAll() {
    setItems([]);
    setResults({});
  }
  function deleteSelected() {
    const toKeep = items.filter((it) => !it.selected);
    const newRes = { ...results };
    items.filter((it) => it.selected).forEach((it) => delete newRes[it.key]);
    setItems(toKeep);
    setResults(newRes);
  }

  async function predictSelected() {
    const sel = items.filter((it) => it.selected);
    if (!sel.length) return;
    const pairs = await Promise.all(
      sel.map(async (it) => {
        try {
          const data = await sendCsvToApi(apiPath, it);
          return [it.key, data] as const;
        } catch (e: any) {
          return [it.key, { error: String(e?.message || e) }] as const;
        }
      })
    );
    const merged: Record<string, any> = { ...results };
    for (const [k, v] of pairs) merged[k] = v;
    setResults(merged);
  }

  const selectedCount = useMemo(
    () => items.filter((i) => i.selected).length,
    [items]
  );

  return (
    <div className="space-y-3 rounded-lg border border-neutral-800 p-3">
      <div className="flex items-center justify-between">
        <div className="text-lg font-semibold">
          {title}{" "}
          <span className="text-xs text-neutral-400">
            {selectedCount} selected
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button className="rounded-md border px-3 py-1 text-sm" onClick={() => setSelectedAll(true)}>Select All</button>
          <button className="rounded-md border px-3 py-1 text-sm" onClick={() => setSelectedAll(false)}>Clear</button>
          <button className="rounded-md border px-3 py-1 text-sm" onClick={deleteSelected}>Delete</button>
          <button className="rounded-md bg-violet-600 px-3 py-1 text-sm text-white" onClick={predictSelected}>Predict</button>
          <button className="rounded-md border px-3 py-1 text-sm" onClick={clearAll}>Hide Results</button>
          <label className="ml-3 cursor-pointer rounded-md border px-3 py-1 text-sm">
            Upload CSV
            <input type="file" accept=".csv,text/csv" multiple onChange={onPickFiles} className="hidden" />
          </label>
        </div>
      </div>

      {/* 预览卡片 */}
      <div className="space-y-2">
        {items.map((it) => (
          <div key={it.key} className={`rounded-md border p-2 ${it.selected ? "ring-1 ring-violet-600" : ""}`}>
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={!!it.selected}
                  onChange={(e) =>
                    setItems((prev) =>
                      prev.map((x) =>
                        x.key === it.key ? { ...x, selected: e.target.checked } : x
                      )
                    )
                  }
                />
                <span className="font-medium">{it.key}</span>
              </label>
              <span className="text-xs text-neutral-400">(showing first 2 rows)</span>
            </div>
            <div className="mt-2 overflow-auto rounded bg-neutral-900 p-2">
              <table className="min-w-full text-sm">
                <tbody>
                  {it.rows.slice(0, 2).map((row, i) => (
                    <tr key={i}>
                      {row.map((cell, j) => (
                        <td key={j} className="whitespace-pre px-2 py-1">{cell}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {results[it.key] && (
              <div className="mt-3 rounded bg-neutral-900 p-2">
                <div className="text-xs text-neutral-400 mb-1">Results</div>
                <pre className="whitespace-pre-wrap text-xs">
                  {JSON.stringify(results[it.key], null, 2)}
                </pre>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
