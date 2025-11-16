// app/api/predict/clinical/route.ts
import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";

/* ---------- CSV helpers ---------- */
function parseCsvToRows(csv: string): string[][] {
  const lines = csv.replace(/\r/g, "").split("\n").filter(Boolean);
  const rows: string[][] = [];
  for (const line of lines) {
    let cur = "", inQ = false;
    const row: string[] = [];
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQ && line[i + 1] === '"') { cur += '"'; i++; }
        else inQ = !inQ;
      } else if (ch === "," && !inQ) {
        row.push(cur); cur = "";
      } else cur += ch;
    }
    row.push(cur);
    rows.push(row);
  }
  return rows;
}

function rowsToObjects(rows: string[][]): any[] {
  if (!rows.length) return [];
  const headers = rows[0].map(h => h.trim());
  const out: any[] = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r.length || r.every(c => c.trim() === "")) continue;
    const obj: any = {};
    for (let j = 0; j < headers.length; j++) {
      const k = headers[j];
      const v = r[j] ?? "";
      const low = v.trim().toLowerCase();
      if (low === "true" || low === "false") obj[k] = low === "true";
      else if (/^-?\d+(\.\d+)?$/.test(v.trim())) obj[k] = Number(v);
      else obj[k] = v;
    }
    out.push(obj);
  }
  return out;
}

/* ---------- Normalize backend response to { probability, label } ---------- */
function normalizeClinical(d: any) {
  const obj = Array.isArray(d) ? (d[0] ?? {}) : (d ?? {});
  let p =
    obj.prob ??
    obj.probability ??
    obj.p_clinical ??
    obj.p ??
    obj.p_lab; // 兜底兼容

  if (typeof p === "number" && p > 1) p = p / 100; // 0~100 → 0~1
  const threshold = typeof obj.threshold === "number" ? obj.threshold : 0.5;
  const label =
    typeof p === "number"
      ? (p >= threshold ? "PNEUMONIA" : "NORMAL")
      : "UNKNOWN";

  return {
    probability: typeof p === "number" ? p : undefined, // 0~1
    label,
    threshold,
    raw: d, // 保留原始返回，便于排查
  };
}

/* ---------- Route ---------- */
export async function POST(req: NextRequest) {
  try {
    const base =
      process.env.CLINICAL_API_URL ||
      process.env.NEXT_PUBLIC_CLINICAL_API ||
      "";
    if (!base) {
      return NextResponse.json(
        { error: "CLINICAL_API_URL not set" },
        { status: 500 }
      );
    }

    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "missing 'file'" }, { status: 400 });
    }

    // 1) 解析 CSV → JSON
    const text = await file.text();
    const rows = parseCsvToRows(text);
    const payload = rowsToObjects(rows);

    // 2) 调 Clinical R 后端（它收 JSON 的 /predict）
    const r = await fetch(`${base}/predict`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    const bodyText = await r.text();
    if (!r.ok) {
      return NextResponse.json(
        { error: `clinical backend ${r.status}`, body: bodyText.slice(0, 500) },
        { status: 500 }
      );
    }

    // 3) 规范化为 { probability, label }
    let data: any;
    try { data = JSON.parse(bodyText); } catch { data = bodyText; }
    return NextResponse.json(normalizeClinical(data));
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || String(e) }, { status: 500 });
  }
}
