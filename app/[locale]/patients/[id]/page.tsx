"use client";

import { useEffect, useMemo, useState } from "react";
import { useParams, useRouter } from "next/navigation";

/* ---------------- Types ---------------- */
type Asset = { key: string; url?: string; selected?: boolean };
type CsvItem = { key: string; rows: string[][]; selected?: boolean; kind: "labs" | "clinical" };

type ImageResult = {
  prob_normal?: number;
  prob_pneumonia?: number;
  threshold?: number;
  label?: string; // 允许缺省，渲染时兜底
};

/* ---------------- Utils ---------------- */
// 简单 CSV 预览
function parseCsv(text: string, maxRows = 5): string[][] {
  const lines = text.replace(/\r/g, "").split("\n").filter(Boolean);
  const out: string[][] = [];
  for (let li = 0; li < lines.length && out.length < maxRows; li++) {
    const line = lines[li];
    const row: string[] = [];
    let cur = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') { cur += '"'; i++; }
        else { inQuotes = !inQuotes; }
      } else if (ch === "," && !inQuotes) {
        row.push(cur); cur = "";
      } else {
        cur += ch;
      }
    }
    row.push(cur);
    out.push(row);
  }
  return out;
}

function safeUpper(v?: string) {
  return (v ?? "").toString().trim().toUpperCase();
}

// 百分比安全显示
function pct(n: number | undefined, digits = 3) {
  if (typeof n !== "number" || !Number.isFinite(n)) return "—";
  return `${(n * 100).toFixed(digits)}%`;
}

// 任意值转 number
function toNum(v: any): number | undefined {
  if (v === null || v === undefined) return undefined;
  const n = typeof v === "string" ? parseFloat(v) : Number(v);
  return Number.isFinite(n) ? n : undefined;
}

function parseMaybeJSON(v: any): any {
  if (typeof v === "string") {
    try { return JSON.parse(v); } catch {}
  }
  return v;
}

/** 从“消息字符串”中宽松提取对象
 *  例如："✅ Prediction result: { prob_normal: 0.98, label: 'NORMAL', }"
 *  - 给未引号键加引号
 *  - 单引号转双引号
 *  - 去掉尾逗号
 */
function parseLooseObjectFromMessage(msg: string): any | undefined {
  const start = msg.indexOf("{");
  const end = msg.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return undefined;
  let body = msg.slice(start, end + 1);

  body = body.replace(/([{,\s])([A-Za-z_][A-Za-z0-9_]*)\s*:/g, '$1"$2":'); // 键加引号
  body = body.replace(/'/g, '"');                                         // 单引号->双引号
  body = body.replace(/,\s*([}\]])/g, "$1");                               // 去尾逗号

  try { return JSON.parse(body); } catch { return undefined; }
}

// 统一抽取器：兼容对象/字符串、不同字段名与包裹层
function extractResult(rawIn: any): {
  prob_normal?: number;
  prob_pneumonia?: number;
  threshold?: number;
  label?: string;
} {
  // 0) 纯字符串：尝试从消息里抠对象
  if (typeof rawIn === "string") {
    const msgObj = parseLooseObjectFromMessage(rawIn);
    if (msgObj) return extractResult(msgObj);
  }
  // 1) 对象里有 message
  if (rawIn && typeof rawIn === "object" && typeof rawIn.message === "string") {
    const msgObj = parseLooseObjectFromMessage(rawIn.message);
    if (msgObj) return extractResult(msgObj);
  }

  // 2) 常见包裹层
  const raw = parseMaybeJSON(rawIn);
  let src: any = parseMaybeJSON(
    raw?.result ?? raw?.prediction ?? raw?.data ?? raw?.payload ?? raw
  );

  // 3) 如果还拿不到值，但存在 src.output，则深入解析
  //    - 可能是对象
  //    - 也可能是字符串（单引号/尾逗号/未加引号键名）
  const grab = (obj: any) => {
    const prob_normal =
      toNum(obj?.prob_normal) ??
      toNum(obj?.probNormal) ??
      toNum(obj?.normal_prob) ??
      toNum(obj?.normalProbability) ??
      toNum(obj?.normal);

    const prob_pneumonia =
      toNum(obj?.prob_pneumonia) ??
      toNum(obj?.probPneumonia) ??
      toNum(obj?.pneumonia_prob) ??
      toNum(obj?.pneumoniaProbability) ??
      toNum(obj?.pneumonia);

    const threshold =
      toNum(obj?.threshold) ??
      toNum(obj?.cutoff) ??
      toNum(obj?.thresh);

    let label: string | undefined =
      (obj?.label ?? obj?.pred_label ?? obj?.prediction ?? obj?.class)?.toString();

    if (!label && typeof threshold === "number" && typeof prob_pneumonia === "number") {
      label = prob_pneumonia >= threshold ? "PNEUMONIA" : "NORMAL";
    }
    return { prob_normal, prob_pneumonia, threshold, label };
  };

  // 先尝试直接从 src 抓
  let out = grab(src);

  // 如果三大数值都拿不到，再看 src.output
  const allMissing =
    out.prob_normal === undefined &&
    out.prob_pneumonia === undefined &&
    out.threshold === undefined;

  if (allMissing && src?.output !== undefined) {
    let inner = src.output;
    if (typeof inner === "string") {
      // 可能是 "✅ Prediction result: { ... }" 或 "{ 'prob_normal': 0.98, ... }"
      inner =
        parseLooseObjectFromMessage(inner) ??
        parseMaybeJSON(inner) ??
        inner; // 兜底
    }
    if (typeof inner === "object") {
      out = grab(inner);
    }
  }

  return out;
}


function labelBadgeColor(label?: string) {
  const L = safeUpper(label);
  if (L === "NORMAL") return "bg-green-600";
  if (L === "PNEUMONIA") return "bg-red-600";
  return "bg-zinc-600";
}

/* ---------------- Small UI helpers ---------------- */
function SectionCard(props: { title: React.ReactNode; children: React.ReactNode; right?: React.ReactNode; className?: string }) {
  return (
    <section className={`rounded-lg border bg-background ${props.className ?? ""}`}>
      <div className="flex items-center justify-between px-4 py-3 border-b">
        <h2 className="font-medium">{props.title}</h2>
        {props.right}
      </div>
      <div className="p-4">{props.children}</div>
    </section>
  );
}

function TablePreview({ rows }: { rows: string[][] }) {
  return (
    <div className="overflow-x-auto rounded-md border">
      <table className="w-full text-xs table-fixed">
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-b last:border-0">
              {r.map((c, j) => (
                <td key={j} className="px-3 py-2 whitespace-nowrap overflow-hidden text-ellipsis">{c}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="text-[10px] text-muted-foreground px-3 py-1">(showing first {rows.length} rows)</div>
    </div>
  );
}

/* ---------------- Page ---------------- */
export default function PatientDetailPage({ params }: { params: { id: string } }) {
  const router = useRouter();
  const { locale } = useParams() as { locale?: string };
  const prefix = locale ? `/${locale}` : "";
  const patientId = params.id;

  // images
  const [assets, setAssets] = useState<Asset[]>([]);
  const selectedImageCount = useMemo(() => assets.filter(a => a.selected).length, [assets]);
  const [imageFiles, setImageFiles] = useState<FileList | null>(null);

  // csv
  const [labFile, setLabFile] = useState<File | null>(null);
  const [clinicalFile, setClinicalFile] = useState<File | null>(null);
  const [labs, setLabs] = useState<CsvItem[]>([]);
  const [clinicals, setClinicals] = useState<CsvItem[]>([]);
  const selectedLabs = useMemo(() => labs.filter(x => x.selected), [labs]);
  const selectedClin = useMemo(() => clinicals.filter(x => x.selected), [clinicals]);

  // image results
  const [imgResults, setImgResults] = useState<Record<string, ImageResult>>({});
  const hasAnyImgResult = Object.keys(imgResults).length > 0;
  const [showImgResults, setShowImgResults] = useState(false);

  const [loading, setLoading] = useState(false);

  async function refresh() {
    const res = await fetch(`/api/patients/${patientId}/assets`);
    if (!res.ok) { alert("Failed to load assets"); return; }
    const list: Asset[] = await res.json();

    // images
    const images = list.filter(a => !a.key.toLowerCase().endsWith(".csv"));
    setAssets(images.map(a => ({ ...a, selected: false })));

    // csv
    const csvs = list.filter(a => a.key.toLowerCase().endsWith(".csv"));
    const l: CsvItem[] = [];
    const c: CsvItem[] = [];
    for (const it of csvs) {
      try {
        const txt = await fetch(it.url as string).then(r => r.text());
        const rows = parseCsv(txt, 5);
        if (it.key.includes("/labs/")) l.push({ key: it.key, rows, selected: false, kind: "labs" });
        else c.push({ key: it.key, rows, selected: false, kind: "clinical" });
      } catch {}
    }
    setLabs(l);
    setClinicals(c);
  }
  useEffect(() => { refresh(); /* eslint-disable-line react-hooks/exhaustive-deps */ }, [patientId]);

  /* ---------- Helpers ---------- */
  function goManage() { router.push(`${prefix}/patients`); }
  function closePage() { if (history.length > 1) history.back(); else window.close(); }

  function toggleImage(i: number) {
    setAssets(prev => {
      const next = [...prev];
      next[i] = { ...next[i], selected: !next[i].selected };
      return next;
    });
  }
  function selectAllImages(v: boolean) { setAssets(prev => prev.map(a => ({ ...a, selected: v }))); }
  function selectAllLabs(v: boolean) { setLabs(prev => prev.map(x => ({ ...x, selected: v }))); }
  function selectAllClin(v: boolean) { setClinicals(prev => prev.map(x => ({ ...x, selected: v }))); }

  /* ---------- Upload ---------- */
  async function uploadImages() {
    if (!imageFiles?.length) return;
    setLoading(true);
    try {
      for (const file of Array.from(imageFiles)) {
        const pres = await fetch(`/api/patients/${patientId}/upload/presign`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ model_name: "pneumonia_xray", filename: file.name, contentType: file.type })
        }).then(r => r.json());
        await fetch(pres.url, { method: "PUT", body: file, headers: { "Content-Type": file.type } });
      }
    } finally {
      setImageFiles(null); setLoading(false); refresh();
    }
  }

  async function uploadCsv(kind: "labs" | "clinical", file: File | null) {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".csv")) { alert("Please upload a .csv"); return; }
    setLoading(true);
    try {
      const pres = await fetch(`/api/patients/${patientId}/upload/presign`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model_name: kind, filename: file.name, contentType: "text/csv" })
      }).then(r => r.json());
      await fetch(pres.url, { method: "PUT", body: file, headers: { "Content-Type": "text/csv" } });
    } finally {
      if (kind === "labs") setLabFile(null);
      else setClinicalFile(null);
      setLoading(false); refresh();
    }
  }

  /* ---------- Run / Delete ---------- */
  async function runImages() {
    const picked = assets.filter(a => a.selected);
    if (!picked.length) return alert("Select images first.");
    setLoading(true);
    try {
      const newResults: Record<string, ImageResult> = {};
      for (const a of picked) {
        const r = await fetch(`/api/predictions/run`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ patient_id: patientId, model_name: "pneumonia_xray", file_key: a.key })
        });

        // 可能返回对象，也可能返回“消息字符串”
        const text = await r.text();
        let data: any;
        try { data = JSON.parse(text); } catch { data = text; }

        const ex = extractResult(data);
        newResults[a.key] = {
          prob_normal: ex.prob_normal,
          prob_pneumonia: ex.prob_pneumonia,
          threshold: ex.threshold,
          label: ex.label ?? "UNKNOWN"
        };

        console.log("raw infer (text):", text, "-> parsed:", newResults[a.key]);
      }
      setImgResults(prev => ({ ...prev, ...newResults }));
      setShowImgResults(true);
    } finally { setLoading(false); }
  }

  async function runCsv(kind: "labs" | "clinical") {
    const picked = (kind === "labs" ? labs : clinicals).filter(x => x.selected);
    if (!picked.length) return alert(`Select ${kind} CSV first.`);
    setLoading(true);
    try {
      for (const x of picked) {
        const r = await fetch(`/api/predictions/run-csv`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ patient_id: patientId, kind, file_key: x.key })
        });
        const data = await r.json();
        console.log("csv result:", data);
      }
      alert(`${kind === "labs" ? "Lab" : "Clinical"} CSV prediction submitted!`);
    } finally { setLoading(false); }
  }

  async function deleteKeys(keys: string[]) {
    if (!keys.length) return;
    if (!confirm(`Delete ${keys.length} file(s)?`)) return;
    setLoading(true);
    try {
      await fetch(`/api/patients/${patientId}/assets/delete`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ keys })
      });
      // 同步清除结果
      setImgResults(prev => {
        const n = { ...prev };
        keys.forEach(k => { delete n[k]; });
        return n;
      });
    } finally { setLoading(false); refresh(); }
  }

  const delSelectedImages = () => deleteKeys(assets.filter(a => a.selected).map(a => a.key));
  const delSelectedLabs = () => deleteKeys(labs.filter(x => x.selected).map(x => x.key));
  const delSelectedClin = () => deleteKeys(clinicals.filter(x => x.selected).map(x => x.key));

  /* ---------- Render ---------- */
  return (
    <div className="max-w-7xl mx-auto px-4 py-6 space-y-6">
      {/* Header */}
      <div className="flex items-start justify-between">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold">Patient Page</h1>
          <p className="text-sm text-muted-foreground truncate">
            Patient ID: <span className="font-mono">{patientId}</span>
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={goManage} className="px-3 py-2 rounded-md border hover:bg-muted">Manage</button>
          <button onClick={refresh} className="px-3 py-2 rounded-md border hover:bg-muted">Refresh</button>
          <button onClick={closePage} className="w-8 h-8 flex items-center justify-center rounded-md border border-gray-600 text-gray-300 hover:text-white hover:bg-red-600 transition" title="Close">×</button>
        </div>
      </div>

      {/* Uploads */}
      <SectionCard title="Upload Patient Images">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <input type="file" multiple accept="image/*" onChange={(e) => setImageFiles(e.target.files)} />
          <button disabled={!imageFiles?.length || loading} onClick={uploadImages} className="rounded bg-primary text-primary-foreground px-3 py-2 disabled:opacity-50">
            {loading ? "Uploading..." : "Upload Images"}
          </button>
        </div>
      </SectionCard>

      <SectionCard title="Lab Results (CSV)">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <input type="file" accept=".csv,text/csv" onChange={(e) => setLabFile(e.target.files?.[0] ?? null)} />
          <button disabled={!labFile || loading} onClick={() => uploadCsv("labs", labFile)} className="rounded bg-primary text-primary-foreground px-3 py-2 disabled:opacity-50">
            {loading ? "Uploading..." : "Upload Lab CSV"}
          </button>
        </div>
      </SectionCard>

      <SectionCard title="Clinical Manifestations (CSV)">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <input type="file" accept=".csv,text/csv" onChange={(e) => setClinicalFile(e.target.files?.[0] ?? null)} />
          <button disabled={!clinicalFile || loading} onClick={() => uploadCsv("clinical", clinicalFile)} className="rounded bg-primary text-primary-foreground px-3 py-2 disabled:opacity-50">
            {loading ? "Uploading..." : "Upload Clinical CSV"}
          </button>
        </div>
      </SectionCard>

      {/* Images section with actions */}
      <SectionCard
        title={
          <div className="flex items-center gap-2">
            <span>Patient Images</span>
            <span className="text-xs text-muted-foreground">{selectedImageCount > 0 ? `${selectedImageCount} selected` : ""}</span>
          </div>
        }
        right={
          <div className="hidden md:flex items-center gap-2">
            <button onClick={() => selectAllImages(true)} disabled={assets.length === 0} className="rounded border px-3 py-1.5 disabled:opacity-50">Select All</button>
            <button onClick={() => selectAllImages(false)} disabled={assets.length === 0} className="rounded border px-3 py-1.5 disabled:opacity-50">Clear</button>
            <button onClick={delSelectedImages} disabled={!assets.some(a => a.selected)} className="rounded border px-3 py-1.5 disabled:opacity-50">Delete</button>
            <button disabled={!assets.some(a => a.selected) || loading} onClick={runImages} className="rounded bg-indigo-600 text-white px-3 py-2 disabled:opacity-50">
              {loading ? "Processing..." : "Predict"}
            </button>
            {hasAnyImgResult && (
              <button onClick={() => setShowImgResults(v => !v)} className="rounded border px-3 py-1.5">
                {showImgResults ? "Hide Results" : "Show Results"}
              </button>
            )}
          </div>
        }
      >
        <div className="md:hidden mb-3 flex items-center gap-2">
          <button onClick={() => selectAllImages(true)} disabled={assets.length === 0} className="rounded border px-3 py-1.5 disabled:opacity-50">Select All</button>
          <button onClick={() => selectAllImages(false)} disabled={assets.length === 0} className="rounded border px-3 py-1.5 disabled:opacity-50">Clear</button>
          <button onClick={delSelectedImages} disabled={!assets.some(a => a.selected)} className="rounded border px-3 py-1.5 disabled:opacity-50">Delete</button>
          <button disabled={!assets.some(a => a.selected) || loading} onClick={runImages} className="rounded bg-indigo-600 text-white px-3 py-2 disabled:opacity-50">{loading ? "Processing..." : "Predict"}</button>
          {hasAnyImgResult && (
            <button onClick={() => setShowImgResults(v => !v)} className="rounded border px-3 py-1.5">
              {showImgResults ? "Hide Results" : "Show Results"}
            </button>
          )}
        </div>

        {/* 图片网格 */}
        {assets.length === 0 ? (
          <p className="text-sm text-muted-foreground">No images yet. Upload to start.</p>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
            {assets.map((a, i) => {
              const res = imgResults[a.key];
              return (
                <div
                  key={a.key}
                  className={`relative border rounded-lg overflow-hidden cursor-pointer ${a.selected ? "ring-2 ring-indigo-500" : ""}`}
                  onClick={() => toggleImage(i)}
                  title={a.key}
                >
                  <img src={a.url} alt={a.key} className="w-full h-40 object-cover" />
                  <div className="absolute bottom-0 left-0 right-0 bg-black/45 text-[10px] text-white px-2 py-1 truncate">
                    {a.key.split("/").pop()}
                  </div>
                  {res && (
                    <div className={`absolute top-2 right-2 text-[10px] text-white px-2 py-1 rounded ${labelBadgeColor(res.label)}`}>
                      {res.label ?? "UNKNOWN"}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* 结果面板 */}
        {hasAnyImgResult && showImgResults && (
          <div className="mt-4 rounded-md border bg-zinc-900">
            <div className="px-3 py-2 border-b text-sm font-medium">Results</div>
            <div className="p-3 overflow-x-auto">
              <table className="min-w-[640px] w-full text-xs">
                <thead className="text-left text-zinc-300">
                  <tr>
                    <th className="py-2 pr-3">Image</th>
                    <th className="py-2 pr-3">Label</th>
                    <th className="py-2 pr-3">Prob. Normal</th>
                    <th className="py-2 pr-3">Prob. Pneumonia</th>
                    <th className="py-2 pr-3">Threshold</th>
                  </tr>
                </thead>
                <tbody className="text-zinc-200">
                  {assets.map(a => {
                    const r = imgResults[a.key];
                    if (!r) return null;
                    return (
                      <tr key={a.key} className="border-t border-zinc-800">
                        <td className="py-2 pr-3 font-mono truncate">{a.key.split("/").pop()}</td>
                        <td className="py-2 pr-3">
                          <span className={`text-white text-[10px] px-2 py-1 rounded ${labelBadgeColor(r.label)}`}>
                            {r.label ?? "UNKNOWN"}
                          </span>
                        </td>
                        <td className="py-2 pr-3">{pct(r.prob_normal)}</td>
                        <td className="py-2 pr-3">{pct(r.prob_pneumonia)}</td>
                        <td className="py-2 pr-3">{typeof r.threshold === "number" ? r.threshold : "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </SectionCard>

      {/* Lab Results section */}
      <SectionCard
        title={<div className="flex items-center gap-2"><span>Lab Results</span><span className="text-xs text-muted-foreground">{selectedLabs.length > 0 ? `${selectedLabs.length} selected` : ""}</span></div>}
        right={
          <div className="hidden md:flex items-center gap-2">
            <button onClick={() => selectAllLabs(true)} disabled={labs.length === 0} className="rounded border px-3 py-1.5 disabled:opacity-50">Select All</button>
            <button onClick={() => selectAllLabs(false)} disabled={labs.length === 0} className="rounded border px-3 py-1.5 disabled:opacity-50">Clear</button>
            <button onClick={delSelectedLabs} disabled={!labs.some(x => x.selected)} className="rounded border px-3 py-1.5 disabled:opacity-50">Delete</button>
            <button onClick={() => runCsv("labs")} disabled={!labs.some(x => x.selected) || loading} className="rounded bg-indigo-600 text-white px-3 py-2 disabled:opacity-50">
              {loading ? "Processing..." : "Predict"}
            </button>
          </div>
        }
      >
        <div className="md:hidden mb-3 flex items-center gap-2">
          <button onClick={() => selectAllLabs(true)} disabled={labs.length === 0} className="rounded border px-3 py-1.5 disabled:opacity-50">Select All</button>
          <button onClick={() => selectAllLabs(false)} disabled={labs.length === 0} className="rounded border px-3 py-1.5 disabled:opacity-50">Clear</button>
          <button onClick={delSelectedLabs} disabled={!labs.some(x => x.selected)} className="rounded border px-3 py-1.5 disabled:opacity-50">Delete</button>
          <button onClick={() => runCsv("labs")} disabled={!labs.some(x => x.selected) || loading} className="rounded bg-indigo-600 text-white px-3 py-2 disabled:opacity-50">{loading ? "Processing..." : "Run"}</button>
        </div>

        {labs.length === 0 ? (
          <p className="text-sm text-muted-foreground">No Lab Results CSVs yet.</p>
        ) : (
          <div className="space-y-4">
            {labs.map((p, idx) => (
              <div key={p.key} className={`rounded border p-3 ${p.selected ? "ring-2 ring-indigo-500" : ""}`} onClick={() => setLabs(prev => { const n=[...prev]; n[idx]={...n[idx], selected: !n[idx].selected}; return n; })}>
                <div className="text-xs text-muted-foreground truncate font-mono mb-2">{p.key.split("/").pop()}</div>
                <TablePreview rows={p.rows} />
              </div>
            ))}
          </div>
        )}
      </SectionCard>

      {/* Clinical section */}
      <SectionCard
        title={<div className="flex items-center gap-2"><span>Clinical Manifestations</span><span className="text-xs text-muted-foreground">{selectedClin.length > 0 ? `${selectedClin.length} selected` : ""}</span></div>}
        right={
          <div className="hidden md:flex items-center gap-2">
            <button onClick={() => selectAllClin(true)} disabled={clinicals.length === 0} className="rounded border px-3 py-1.5 disabled:opacity-50">Select All</button>
            <button onClick={() => selectAllClin(false)} disabled={clinicals.length === 0} className="rounded border px-3 py-1.5 disabled:opacity-50">Clear</button>
            <button onClick={delSelectedClin} disabled={!clinicals.some(x => x.selected)} className="rounded border px-3 py-1.5 disabled:opacity-50">Delete</button>
            <button onClick={() => runCsv("clinical")} disabled={!clinicals.some(x => x.selected) || loading} className="rounded bg-indigo-600 text-white px-3 py-2 disabled:opacity-50">
              {loading ? "Processing..." : "Predict"}
            </button>
          </div>
        }
      >
        <div className="md:hidden mb-3 flex items-center gap-2">
          <button onClick={() => selectAllClin(true)} disabled={clinicals.length === 0} className="rounded border px-3 py-1.5 disabled:opacity-50">Select All</button>
          <button onClick={() => selectAllClin(false)} disabled={clinicals.length === 0} className="rounded border px-3 py-1.5 disabled:opacity-50">Clear</button>
          <button onClick={delSelectedClin} disabled={!clinicals.some(x => x.selected)} className="rounded border px-3 py-1.5 disabled:opacity-50">Delete</button>
          <button onClick={() => runCsv("clinical")} disabled={!clinicals.some(x => x.selected) || loading} className="rounded bg-indigo-600 text-white px-3 py-2 disabled:opacity-50">{loading ? "Processing..." : "Run"}</button>
        </div>

        {clinicals.length === 0 ? (
          <p className="text-sm text-muted-foreground">No Clinical Manifestations CSVs yet.</p>
        ) : (
          <div className="space-y-4">
            {clinicals.map((p, idx) => (
              <div key={p.key} className={`rounded border p-3 ${p.selected ? "ring-2 ring-indigo-500" : ""}`} onClick={() => setClinicals(prev => { const n=[...prev]; n[idx]={...n[idx], selected: !n[idx].selected}; return n; })}>
                <div className="text-xs text-muted-foreground truncate font-mono mb-2">{p.key.split("/").pop()}</div>
                <TablePreview rows={p.rows} />
              </div>
            ))}
          </div>
        )}
      </SectionCard>
    </div>
  );
}
