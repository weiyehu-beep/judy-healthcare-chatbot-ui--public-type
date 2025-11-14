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
    const CLINICAL_API_URL = process.env.CLINICAL_API_URL;
    if (!CLINICAL_API_URL) {
      return NextResponse.json({ error: "CLINICAL_API_URL not set" }, { status: 500 });
    }

    // 同样兼容 multipart(File) 与 JSON({ csvText })
    let bodyToSend: BodyInit;
    let headers: HeadersInit;

    const contentType = req.headers.get("content-type") || "";
    if (contentType.includes("multipart/form-data")) {
      const form = await req.formData();
      const file = form.get("csv");
      if (!(file instanceof File)) {
        return NextResponse.json({ error: "csv file missing" }, { status: 400 });
      }
      const fd = new FormData();
      fd.append("file", file, file.name || "clinical.csv");
      bodyToSend = fd;
      headers = {};
    } else {
      const json = await req.json().catch(() => ({}));
      const csvText = json?.csvText as string | undefined;
      if (!csvText) {
        return NextResponse.json({ error: "csvText missing" }, { status: 400 });
      }
      bodyToSend = csvText;
      headers = { "content-type": "text/csv" };
    }

    const { fetcher, clear } = withTimeout(`${CLINICAL_API_URL}/predict`, { method: "POST", body: bodyToSend, headers }, 30000);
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
