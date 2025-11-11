import { NextRequest } from "next/server";
import { parse } from "csv-parse/sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const URL_V2 = process.env.R_BACKEND_URL_V2 || "http://127.0.0.1:8001";

function json(data: any, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
}

export async function OPTIONS() {
  return new Response(null, {
    status: 200,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
    },
  });
}

export async function POST(req: NextRequest) {
  try {
    const ct = req.headers.get("content-type") || "";
    let payload: any;

    if (ct.includes("multipart/form-data")) {
      // 如果你以后也要让 v2 支持 CSV 上传，可保留这个分支
      const form = await req.formData();
      const file = form.get("file") as File | null;
      if (!file) return json({ error: "No file uploaded" }, 400);
      const buf = Buffer.from(await file.arrayBuffer());
      const rows = parse(buf, { columns: true, skip_empty_lines: true, trim: true }) as any[];
      if (!rows.length) return json({ error: "Empty CSV" }, 400);
      payload = rows.length === 1 ? rows[0] : rows;
    } else {
      try {
        payload = await req.json(); // v2 期望 JSON（patient features）
      } catch {
        return json({ error: "Invalid JSON body" }, 400);
      }
    }

    // 15s 超时保护
    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), 15000);

    const r = await fetch(`${URL_V2}/predict`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    }).finally(() => clearTimeout(t));

    const text = await r.text();
    return new Response(text || "{}", {
      status: r.status,
      headers: { "content-type": "application/json" },
    });
  } catch (e: any) {
    return json({ error: e?.message || "proxy failed" }, 500);
  }
}
