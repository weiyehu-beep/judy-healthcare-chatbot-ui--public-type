// app/api/predictions/run-csv/route.ts
export const runtime = "nodejs";

import { NextRequest, NextResponse } from "next/server";

/* ---------- env ---------- */
const LAB_BASE = process.env.R_BACKEND_URL || "http://127.0.0.1:8000";
const CLN_BASE = process.env.R_BACKEND_URL_V2 || "http://127.0.0.1:8001";
const CSV_MODE = (process.env.CSV_BACKEND_MODE || "").toLowerCase(); // 可选：'json'

/* ---------- small utils ---------- */
const join = (b: string, p: string) => `${b.replace(/\/+$/, "")}/${p.replace(/^\/+/, "")}`;
const originOf = (req: NextRequest) => new URL(req.url).origin;

async function listAssets(origin: string, patientId: string) {
  const r = await fetch(`${origin}/api/patients/${patientId}/assets`, { cache: "no-store" });
  if (!r.ok) throw new Error(`assets api ${r.status}`);
  return (await r.json()) as Array<{ key: string; url?: string }>;
}
async function downloadFile(url: string, name: string) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`fetch csv failed: ${r.status}`);
  const blob = await r.blob();
  return new File([blob], name, { type: "text/csv" });
}
function withTimeout(input: RequestInfo | URL, init: RequestInit = {}, ms = 30000) {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), ms);
  return fetch(input, { ...init, signal: c.signal }).finally(() => clearTimeout(t));
}

/* ---------- upstream calls ---------- */
async function postMultipart(url: string, file: File, field: string) {
  const fd = new FormData();
  fd.append(field, file, file.name || "data.csv");
  return withTimeout(url, { method: "POST", body: fd }, 30000);
}
async function postTextCsv(url: string, file: File) {
  const text = await file.text();
  return withTimeout(url, { method: "POST", headers: { "content-type": "text/csv" }, body: text }, 30000);
}
async function postJson(url: string, file: File, key: string) {
  const text = await file.text();
  return withTimeout(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ [key]: text }),
  }, 30000);
}
function endpoints(kind: "labs" | "clinical") {
  const base = kind === "labs" ? LAB_BASE : CLN_BASE;
  return Array.from(new Set([`${base}/predict`, `${base}/${kind}/predict`]));
}
async function callUpstream(kind: "labs" | "clinical", file: File) {
  const eps = endpoints(kind);
  const preferJson = CSV_MODE === "json";
  let last = "";

  for (const ep of eps) {
    const plans = preferJson
      ? [
          () => postJson(ep, file, "csvText"),
          () => postJson(ep, file, "csv"),
          () => postTextCsv(ep, file),
          () => postMultipart(ep, file, "file"),
          () => postMultipart(ep, file, "csv"),
        ]
      : [
          () => postMultipart(ep, file, "file"),
          () => postMultipart(ep, file, "csv"),
          () => postTextCsv(ep, file),
          () => postJson(ep, file, "csvText"),
          () => postJson(ep, file, "csv"),
        ];

    for (const tryFn of plans) {
      try {
        const r = await tryFn();
        if (r.ok) return { resp: r, url: ep };
        last = `[${ep}] ${r.status} ${await r.text().catch(()=>"")}`;
      } catch (e: any) {
        last = `[${ep}] ${e?.message || "fetch error"}`;
      }
    }
  }
  throw new Error(last || "upstream failed");
}

/* ---------- helpers: safe parse ---------- */
function tryParseJSON(text: string): any | null { try { return JSON.parse(text); } catch { return null; } }

/* ---------- route ---------- */
export async function POST(req: NextRequest) {
  try {
    const { patient_id, kind, file_key } = await req.json();
    if (!patient_id || !file_key || (kind !== "labs" && kind !== "clinical")) {
      return NextResponse.json({ error: "missing params: patient_id, file_key, kind(labs|clinical)" }, { status: 400 });
    }

    // 1) 找到 CSV 下载地址
    const origin = originOf(req);
    const assets = await listAssets(origin, patient_id);
    const fileUrl = assets.find(a => a.key === file_key)?.url;
    if (!fileUrl) return NextResponse.json({ error: "file url not found" }, { status: 404 });

    // 2) 下载 CSV 成 File
    const file = await downloadFile(fileUrl, file_key.split("/").pop() || `${kind}.csv`);

    // 3) 调用后端模型（多种提交方式/路径，择优成功）
    const { resp, url } = await callUpstream(kind, file);

    // 4) 原始输出（无论是 JSON 还是纯文本）原样带回
    const raw_text = await resp.text();
    const raw_json = tryParseJSON(raw_text); // 尝试 JSON 化（可能是 JSON，也可能是字符串）

    // 直接返回“模型原样输出”，并附上我们命中的 URL（方便排查）
    return NextResponse.json({
      __raw_text: raw_text,
      __raw_json: raw_json,   // 如果能解析出 JSON，这里就是对象；否则为 null
      __used_url: url,
    });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || "unknown error" }, { status: 502 });
  }
}
