export const runtime = "nodejs";

import { NextRequest, NextResponse } from "next/server";

function withTimeout(input: RequestInfo | URL, init: RequestInit = {}, ms = 20000) {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), ms);
  return {
    fetcher: () => fetch(input, { ...init, signal: controller.signal }),
    clear: () => clearTimeout(id),
  };
}

export async function POST(req: NextRequest) {
  try {
    const LAB_API_URL = process.env.LAB_API_URL;
    if (!LAB_API_URL) {
      return NextResponse.json({ error: "LAB_API_URL not set" }, { status: 500 });
    }

    // 既兼容 multipart(File) 也兼容 JSON({ csvText })
    let bodyToSend: BodyInit;
    let headers: HeadersInit;

    const contentType = req.headers.get("content-type") || "";
    if (contentType.includes("multipart/form-data")) {
      const form = await req.formData();
      const file = form.get("csv");
      if (!(file instanceof File)) {
        return NextResponse.json({ error: "csv file missing" }, { status: 400 });
      }
      // 直接把文件转发过去
      const fd = new FormData();
      fd.append("file", file, file.name || "lab.csv");
      bodyToSend = fd;
      headers = {}; // fetch 会自动带 multipart 边界
    } else {
      // JSON 模式：{ csvText: string }
      const json = await req.json().catch(() => ({}));
      const csvText = json?.csvText as string | undefined;
      if (!csvText) {
        return NextResponse.json({ error: "csvText missing" }, { status: 400 });
      }
      bodyToSend = csvText;
      headers = { "content-type": "text/csv" };
    }

    const { fetcher, clear } = withTimeout(`${LAB_API_URL}/predict`, { method: "POST", body: bodyToSend, headers }, 30000);
    const resp = await fetcher();
    clear();

    if (!resp.ok) {
      const text = await resp.text().catch(() => "");
      return NextResponse.json({ error: "upstream error", detail: text }, { status: 502 });
    }

    const data = await resp.json();
    return NextResponse.json(data);
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || "unknown error" }, { status: 500 });
  }
}
