"use client";

import { useEffect, useMemo, useState, ReactNode } from "react";
import { useParams, useRouter } from "next/navigation";

/* ---------------- Types ---------------- */
type Asset = { key: string; url?: string; selected?: boolean };
type CsvItem = { key: string; url?: string; rows: string[][]; selected?: boolean; kind: "labs" | "clinical" };
type ImageResult = { prob_normal?: number; prob_pneumonia?: number; threshold?: number; label?: string };

/* ---------------- Utils ---------------- */
function parseCsv(text: string, maxRows = 5): string[][] {
  const lines = text.replace(/\r/g, "").split("\n").filter(Boolean);
  const out: string[][] = [];
  for (let li = 0; li < lines.length && out.length < maxRows; li++) {
    const line = lines[li];
    const row: string[] = [];
    let cur = "", inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') { cur += '"'; i++; }
        else { inQuotes = !inQuotes; }
      } else if (ch === "," && !inQuotes) { row.push(cur); cur = ""; }
      else { cur += ch; }
    }
    row.push(cur);
    out.push(row);
  }
  return out;
}
const safeUpper = (v?: string) => (v ?? "").toString().trim().toUpperCase();
const pct = (n: number | undefined, digits = 3) => (typeof n !== "number" || !Number.isFinite(n)) ? "—" : `${(n * 100).toFixed(digits)}%`;
const toNum = (v: any): number | undefined => {
  if (v == null) return undefined;
  const n = typeof v === "string" ? parseFloat(v) : Number(v);
  return Number.isFinite(n) ? n : undefined;
};
function parseMaybeJSON(v: any) { if (typeof v === "string") { try { return JSON.parse(v); } catch {} } return v; }
function parseLooseObjectFromMessage(msg: string): any | undefined {
  const start = msg.indexOf("{"); const end = msg.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return undefined;
  let body = msg.slice(start, end + 1);
  body = body.replace(/([{,\s])([A-Za-z_][A-Za-z0-9_]*)\s*:/g, '$1"$2":').replace(/'/g, '"').replace(/,\s*([}\]])/g, "$1");
  try { return JSON.parse(body); } catch { return undefined; }
}
function extractResult(rawIn: any): ImageResult {
  if (typeof rawIn === "string") {
    const obj = parseLooseObjectFromMessage(rawIn);
    if (obj) return extractResult(obj);
  }
  if (rawIn && typeof rawIn === "object" && typeof rawIn.message === "string") {
    const obj = parseLooseObjectFromMessage(rawIn.message);
    if (obj) return extractResult(obj);
  }
  const raw = parseMaybeJSON(rawIn);
  let src: any = parseMaybeJSON(raw?.result ?? raw?.prediction ?? raw?.data ?? raw?.payload ?? raw);
  const grab = (obj: any) => {
    const prob_normal =
      toNum(obj?.prob_normal) ?? toNum(obj?.probNormal) ?? toNum(obj?.normal_prob) ?? toNum(obj?.normalProbability) ?? toNum(obj?.normal);
    const prob_pneumonia =
      toNum(obj?.prob_pneumonia) ?? toNum(obj?.probPneumonia) ?? toNum(obj?.pneumonia_prob) ?? toNum(obj?.pneumoniaProbability) ?? toNum(obj?.pneumonia);
    const threshold = toNum(obj?.threshold) ?? toNum(obj?.cutoff) ?? toNum(obj?.thresh);
    let label: string | undefined = (obj?.label ?? obj?.pred_label ?? obj?.prediction ?? obj?.class)?.toString();
    if (!label && typeof threshold === "number" && typeof prob_pneumonia === "number") {
      label = prob_pneumonia >= threshold ? "PNEUMONIA" : "NORMAL";
    }
    return { prob_normal, prob_pneumonia, threshold, label };
  };
  let out = grab(src);
  const allMissing = out.prob_normal === undefined && out.prob_pneumonia === undefined && out.threshold === undefined;
  if (allMissing && src?.output !== undefined) {
    let inner = src.output;
    if (typeof inner === "string") inner = parseLooseObjectFromMessage(inner) ?? parseMaybeJSON(inner) ?? inner;
    if (typeof inner === "object") out = grab(inner);
  }
  return out;
}
function labelBadgeColor(label?: string) {
  const L = safeUpper(label);
  if (L === "NORMAL") return "bg-green-600";
  if (L === "PNEUMONIA") return "bg-red-600";
  return "bg-zinc-600";
}
function RawBlock({ data }: { data: any }) {
  const text = typeof data === "string" ? data : JSON.stringify(data, null, 2);
  return (
    <pre className="mt-2 max-h-64 overflow-auto rounded-md border bg-black/40 p-3 text-[12px] leading-[1.35] text-zinc-200 whitespace-pre-wrap">
      {text || "—"}
    </pre>
  );
}

/* ------------- 小组件：SectionCard ------------- */
function SectionCard({ title, right, children, className }: { title: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-lg border bg-background ${className ?? ""}`}>
      <div className="flex items-center justify-between px-4 py-3 border-b">
        <h2 className="font-medium">{title}</h2>
        {right}
      </div>
      <div className="p-4">{children}</div>
    </section>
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
  const [showImgResults, setShowImgResults] = useState(false);

  // Lab / Clinical 原样结果
  const [labResults, setLabResults] = useState<Record<string, any>>({});
  const [showLabResults, setShowLabResults] = useState(false);
  const [clinResults, setClinResults] = useState<Record<string, any>>({});
  const [showClinResults, setShowClinResults] = useState(false);

  const [loading, setLoading] = useState(false);

  async function refresh() {
    const res = await fetch(`/api/patients/${patientId}/assets`);
    if (!res.ok) { alert("Failed to load assets"); return; }
    const list: Asset[] = await res.json();

    const images = list.filter(a => !a.key.toLowerCase().endsWith(".csv"));
    setAssets(images.map(a => ({ ...a, selected: false })));

    const csvs = list.filter(a => a.key.toLowerCase().endsWith(".csv"));
    const l: CsvItem[] = [];
    const c: CsvItem[] = [];
    for (const it of csvs) {
      try {
        const txt = await fetch(it.url as string).then(r => r.text());
        const rows = parseCsv(txt, 5);
        if (it.key.includes("/labs/")) l.push({ key: it.key, url: it.url, rows, selected: false, kind: "labs" });
        else c.push({ key: it.key, url: it.url, rows, selected: false, kind: "clinical" });
      } catch {}
    }
    setLabs(l);
    setClinicals(c);
  }
  useEffect(() => { refresh(); /* eslint-disable-line react-hooks/exhaustive-deps */ }, [patientId]);

  /* ---------- Helpers ---------- */
  function goManage() { router.push(`${prefix}/patients`); }
  function closePage() { if (history.length > 1) history.back(); else window.close(); }

  function toggleImage(i: number) { setAssets(prev => { const n=[...prev]; n[i]={...n[i], selected: !n[i].selected}; return n; }); }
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
    } finally { setImageFiles(null); setLoading(false); refresh(); }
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
      if (kind === "labs") setLabFile(null); else setClinicalFile(null);
      setLoading(false); refresh();
    }
  }

  /* ---------- Predict ---------- */
  async function runImages() {
    const picked = assets.filter(a => a.selected);
    if (!picked.length) return alert("Select images first.");
    setLoading(true);
    try {
      const map: Record<string, ImageResult> = {};
      for (const a of picked) {
        const r = await fetch(`/api/predictions/run`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ patient_id: patientId, model_name: "pneumonia_xray", file_key: a.key })
        });
        const text = await r.text();
        let data: any; try { data = JSON.parse(text); } catch { data = text; }
        map[a.key] = { ...extractResult(data), label: extractResult(data).label ?? "UNKNOWN" };
      }
      setImgResults(prev => ({ ...prev, ...map }));
      setShowImgResults(true);
    } finally { setLoading(false); }
  }

  // 把 CSV 原样发给 /api/predict/*
  async function runCsv(kind: "labs" | "clinical") {
    const picked = (kind === "labs" ? labs : clinicals).filter(x => x.selected);
    if (!picked.length) return alert(`Select ${kind} CSV first.`);
    const item = picked[0];
    if (!item.url) return alert("CSV url missing");
    setLoading(true);
    try {
      const blob = await fetch(item.url).then(r => r.blob());
      const file = new File([blob], item.key.split("/").pop() || `${kind}.csv`, { type: "text/csv" });
      const fd = new FormData();
      fd.append("file", file, file.name);
      fetch("/api/predict/labs", { method:"POST", body: fd });

      const endpoint = kind === "labs" ? "/api/predict/labs" : "/api/predict/clinical";
      const res = await fetch(endpoint, { method: "POST", body: fd });
      const data = await res.json();

      if (kind === "labs") {
        setLabResults(prev => ({ ...prev, [item.key]: data?.__raw_json ?? data?.__raw_text ?? data }));
        setShowLabResults(true);
      } else {
        setClinResults(prev => ({ ...prev, [item.key]: data?.__raw_json ?? data?.__raw_text ?? data }));
        setShowClinResults(true);
      }
    } catch (e: any) {
      alert(e?.message || "Prediction failed");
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
      setImgResults(prev => { const n={...prev}; keys.forEach(k=>delete n[k]); return n; });
      setLabResults(prev => { const n={...prev}; keys.forEach(k=>delete n[k]); return n; });
      setClinResults(prev => { const n={...prev}; keys.forEach(k=>delete n[k]); return n; });
    } finally { setLoading(false); refresh(); }
  }

  const delSelectedImages = () => deleteKeys(assets.filter(a => a.selected).map(a => a.key));
  const delSelectedLabs = () => deleteKeys(labs.filter(x => x.selected).map(x => x.key));
  const delSelectedClin = () => deleteKeys(clinicals.filter(x => x.selected).map(x => x.key));

  const hasAnyImgResult = Object.keys(imgResults).length > 0;
  const hasAnyLabResult = Object.keys(labResults).length > 0;
  const hasAnyClinResult = Object.keys(clinResults).length > 0;

  return (
    <div className="max-w-7xl mx-auto px-4 py-6 space-y-6">
      {/* Header */}
      <div className="flex items-start justify-between">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold">Patient Page</h1>
          <p className="text-sm text-muted-foreground truncate">Patient ID: <span className="font-mono">{patientId}</span></p>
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

      {/* Images */}
      <SectionCard
        title={<div className="flex items-center gap-2"><span>Patient Images</span><span className="text-xs text-muted-foreground">{selectedImageCount > 0 ? `${selectedImageCount} selected` : ""}</span></div>}
        right={
          <div className="hidden md:flex items-center gap-2">
            <button onClick={() => selectAllImages(true)} disabled={assets.length === 0} className="rounded border px-3 py-1.5 disabled:opacity-50">Select All</button>
            <button onClick={() => selectAllImages(false)} disabled={assets.length === 0} className="rounded border px-3 py-1.5 disabled:opacity-50">Clear</button>
            <button onClick={delSelectedImages} disabled={!assets.some(a => a.selected)} className="rounded border px-3 py-1.5 disabled:opacity-50">Delete</button>
            <button disabled={!assets.some(a => a.selected) || loading} onClick={runImages} className="rounded bg-indigo-600 text-white px-3 py-2 disabled:opacity-50">{loading ? "Processing..." : "Predict"}</button>
            {hasAnyImgResult && <button onClick={() => setShowImgResults(v => !v)} className="rounded border px-3 py-1.5">{showImgResults ? "Hide Results" : "Show Results"}</button>}
          </div>
        }
      >
        {assets.length === 0 ? (
          <p className="text-sm text-muted-foreground">No images yet. Upload to start.</p>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
            {assets.map((a, i) => {
              const res = imgResults[a.key];
              return (
                <div key={a.key} className={`relative border rounded-lg overflow-hidden cursor-pointer ${a.selected ? "ring-2 ring-indigo-500" : ""}`} onClick={() => toggleImage(i)} title={a.key}>
                  <img src={a.url} alt={a.key} className="w-full h-40 object-cover" />
                  <div className="absolute bottom-0 left-0 right-0 bg-black/45 text-[10px] text-white px-2 py-1 truncate">{a.key.split("/").pop()}</div>
                  {res && <div className={`absolute top-2 right-2 text-[10px] text-white px-2 py-1 rounded ${labelBadgeColor(res.label)}`}>{res.label ?? "UNKNOWN"}</div>}
                </div>
              );
            })}
          </div>
        )}

        {hasAnyImgResult && showImgResults && (
          <div className="mt-4 rounded-md border bg-zinc-900">
            <div className="px-3 py-2 border-b text-sm font-medium">Results</div>
            <div className="p-3 overflow-x-auto">
              <table className="min-w-[640px] w-full text-xs">
                <thead className="text-left text-zinc-300">
                  <tr><th className="py-2 pr-3">Image</th><th className="py-2 pr-3">Label</th><th className="py-2 pr-3">Prob. Normal</th><th className="py-2 pr-3">Prob. Pneumonia</th><th className="py-2 pr-3">Threshold</th></tr>
                </thead>
                <tbody className="text-zinc-200">
                  {assets.map(a => {
                    const r = imgResults[a.key]; if (!r) return null;
                    return (
                      <tr key={a.key} className="border-t border-zinc-800">
                        <td className="py-2 pr-3 font-mono truncate">{a.key.split("/").pop()}</td>
                        <td className="py-2 pr-3"><span className={`text-white text-[10px] px-2 py-1 rounded ${labelBadgeColor(r.label)}`}>{r.label ?? "UNKNOWN"}</span></td>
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

      {/* Lab */}
      <SectionCard
        title={<div className="flex items-center gap-2"><span>Lab Results</span><span className="text-xs text-muted-foreground">{selectedLabs.length > 0 ? `${selectedLabs.length} selected` : ""}</span></div>}
        right={
          <div className="hidden md:flex items-center gap-2">
            <button onClick={() => selectAllLabs(true)} disabled={labs.length === 0} className="rounded border px-3 py-1.5 disabled:opacity-50">Select All</button>
            <button onClick={() => selectAllLabs(false)} disabled={labs.length === 0} className="rounded border px-3 py-1.5 disabled:opacity-50">Clear</button>
            <button onClick={delSelectedLabs} disabled={!labs.some(x => x.selected)} className="rounded border px-3 py-1.5 disabled:opacity-50">Delete</button>
            <button onClick={() => runCsv("labs")} disabled={!labs.some(x => x.selected) || loading} className="rounded bg-indigo-600 text-white px-3 py-2 disabled:opacity-50">{loading ? "Processing..." : "Predict"}</button>
            {hasAnyLabResult && <button onClick={() => setShowLabResults(v => !v)} className="rounded border px-3 py-1.5">{showLabResults ? "Hide Results" : "Show Results"}</button>}
          </div>
        }
      >
        {labs.length === 0 ? (
          <p className="text-sm text-muted-foreground">No Lab Results CSVs yet.</p>
        ) : (
          <div className="space-y-4">
            {labs.map((p, idx) => (
              <div key={p.key} className={`rounded border p-3 ${p.selected ? "ring-2 ring-indigo-500" : ""}`} onClick={() => setLabs(prev => { const n=[...prev]; n[idx]={...n[idx], selected: !n[idx].selected}; return n; })}>
                <div className="text-xs text-muted-foreground truncate font-mono mb-2">{p.key.split("/").pop()}</div>
                <div className="overflow-x-auto rounded-md border">
                  <table className="w-full text-xs table-fixed">
                    <tbody>{p.rows.map((r, i) => (<tr key={i} className="border-b last:border-0">{r.map((c, j) => (<td key={j} className="px-3 py-2 whitespace-nowrap overflow-hidden text-ellipsis">{c}</td>))}</tr>))}</tbody>
                  </table>
                  <div className="text-[10px] text-muted-foreground px-3 py-1">(showing first {p.rows.length} rows)</div>
                </div>
              </div>
            ))}
          </div>
        )}

        {hasAnyLabResult && showLabResults && (
          <div className="mt-4 rounded-md border bg-zinc-900">
            <div className="px-3 py-2 border-b text-sm font-medium">Results</div>
            <div className="p-3 space-y-3">
              {labs.map(l => {
                const r = labResults[l.key]; if (!r) return null;
                return (
                  <div key={l.key} className="rounded border p-3">
                    <div className="text-xs text-zinc-400 font-mono mb-2">{l.key.split("/").pop()}</div>
                    <RawBlock data={r} />
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </SectionCard>

      {/* Clinical */}
      <SectionCard
        title={<div className="flex items-center gap-2"><span>Clinical Manifestations</span><span className="text-xs text-muted-foreground">{selectedClin.length > 0 ? `${selectedClin.length} selected` : ""}</span></div>}
        right={
          <div className="hidden md:flex items-center gap-2">
            <button onClick={() => selectAllClin(true)} disabled={clinicals.length === 0} className="rounded border px-3 py-1.5 disabled:opacity-50">Select All</button>
            <button onClick={() => selectAllClin(false)} disabled={clinicals.length === 0} className="rounded border px-3 py-1.5 disabled:opacity-50">Clear</button>
            <button onClick={delSelectedClin} disabled={!clinicals.some(x => x.selected)} className="rounded border px-3 py-1.5 disabled:opacity-50">Delete</button>
            <button onClick={() => runCsv("clinical")} disabled={!clinicals.some(x => x.selected) || loading} className="rounded bg-indigo-600 text-white px-3 py-2 disabled:opacity-50">{loading ? "Processing..." : "Predict"}</button>
            {hasAnyClinResult && <button onClick={() => setShowClinResults(v => !v)} className="rounded border px-3 py-1.5">{showClinResults ? "Hide Results" : "Show Results"}</button>}
          </div>
        }
      >
        {clinicals.length === 0 ? (
          <p className="text-sm text-muted-foreground">No Clinical Manifestations CSVs yet.</p>
        ) : (
          <div className="space-y-4">
            {clinicals.map((p, idx) => (
              <div key={p.key} className={`rounded border p-3 ${p.selected ? "ring-2 ring-indigo-500" : ""}`} onClick={() => setClinicals(prev => { const n=[...prev]; n[idx]={...n[idx], selected: !n[idx].selected}; return n; })}>
                <div className="text-xs text-muted-foreground truncate font-mono mb-2">{p.key.split("/").pop()}</div>
                <div className="overflow-x-auto rounded-md border">
                  <table className="w-full text-xs table-fixed">
                    <tbody>{p.rows.map((r, i) => (<tr key={i} className="border-b last:border-0">{r.map((c, j) => (<td key={j} className="px-3 py-2 whitespace-nowrap overflow-hidden text-ellipsis">{c}</td>))}</tr>))}</tbody>
                  </table>
                  <div className="text-[10px] text-muted-foreground px-3 py-1">(showing first {p.rows.length} rows)</div>
                </div>
              </div>
            ))}
          </div>
        )}

        {hasAnyClinResult && showClinResults && (
          <div className="mt-4 rounded-md border bg-zinc-900">
            <div className="px-3 py-2 border-b text-sm font-medium">Results</div>
            <div className="p-3 space-y-3">
              {clinicals.map(c => {
                const r = clinResults[c.key]; if (!r) return null;
                return (
                  <div key={c.key} className="rounded border p-3">
                    <div className="text-xs text-zinc-400 font-mono mb-2">{c.key.split("/").pop()}</div>
                    <RawBlock data={r} />
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </SectionCard>
    </div>
  );
}
