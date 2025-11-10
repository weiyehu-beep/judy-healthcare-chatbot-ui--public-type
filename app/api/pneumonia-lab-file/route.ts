import { NextRequest } from "next/server";
import { parse } from "csv-parse/sync";

const R_BACKEND = process.env.R_BACKEND_URL || "";

export async function POST(req: NextRequest) {
  if (!R_BACKEND) {
    return new Response(JSON.stringify({ error: "R_BACKEND_URL not set" }), {
      status: 500,
      headers: { "content-type": "application/json" },
    });
  }

  // 既支持 multipart/form-data（上传CSV），也支持 application/json
  const contentType = req.headers.get("content-type") || "";

  let payload: any = null;

  if (contentType.includes("multipart/form-data")) {
    const form = await req.formData();
    const file = form.get("file") as File | null;

    if (!file) {
      return new Response(JSON.stringify({ error: "No file uploaded" }), {
        status: 400,
        headers: { "content-type": "application/json" },
      });
    }

    const buf = Buffer.from(await file.arrayBuffer());
    // 解析 CSV -> 对象数组（首行是列名，全部按字符串读，R端会自行做类型清洗）
    const rows = parse(buf, {
      columns: true,
      skip_empty_lines: true,
      trim: true,
    }) as Record<string, any>[];

    if (!rows.length) {
      return new Response(JSON.stringify({ error: "Empty CSV" }), {
        status: 400,
        headers: { "content-type": "application/json" },
      });
    }

    payload = rows.length === 1 ? rows[0] : rows; // 1行发对象，多行发数组
  } else {
    // JSON 直传
    try {
      payload = await req.json();
    } catch {
      return new Response(JSON.stringify({ error: "Invalid JSON body" }), {
        status: 400,
        headers: { "content-type": "application/json" },
      });
    }
  }

  // 转发到 R /predict
  const rRes = await fetch(`${R_BACKEND}/predict`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });

  const text = await rRes.text(); // 先拿文本，便于保错
  const body = text ? (() => { try { return JSON.parse(text); } catch { return { raw: text }; } })() : null;

  return new Response(JSON.stringify(body ?? {}), {
    status: rRes.status,
    headers: { "content-type": "application/json" },
  });
}
