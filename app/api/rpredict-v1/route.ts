import { NextRequest } from "next/server";
import { parse } from "csv-parse/sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const URL_V1 = process.env.R_BACKEND_URL_V1 || "http://127.0.0.1:8000";

function json(data: any, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
}

export async function OPTIONS() {
  // 若需跨域可保留；同源调用不影响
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
    const contentType = req.headers.get("content-type") || "";
    let payload: any = null;

    if (contentType.includes("multipart/form-data")) {
      const form = await req.formData();
      const file = form.get("file") as File | null;
      if (!file) return json({ error: "No file uploaded" }, 400);

      const buf = Buffer.from(await file.arrayBuffer());
      const rows = parse(buf, { columns: true, skip_empty_lines: true, trim: true }) as any[];
      if (!rows.length) return json({ error: "Empty CSV" }, 400);
      payload = rows.length === 1 ? rows[0] : rows;
    } else {
      try {
        payload = await req.json();
      } catch {
        return json({ error: "Invalid JSON body" }, 400);
      }
    }

    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), 15000);

    const r = await fetch(`${URL_V1}/predict`, {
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
