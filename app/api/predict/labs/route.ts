// app/api/predict/labs/route.ts
import { NextRequest, NextResponse } from "next/server";
const BASE = process.env.LAB_API_URL || "http://127.0.0.1:8000";

const headerAliases: Record<string,string> = {
  legionella_UA_pos: "legionella_urinary_antigen_pos",
};

function parseCsvToJson(text: string) {
  const lines = text.replace(/\r/g,"").split("\n").filter(Boolean);
  if (!lines.length) return [];
  const headers = lines[0].split(",").map(s => headerAliases[s.trim()] ?? s.trim());
  const coerce = (v: string) => {
    const t = (v ?? "").trim().replace(/^"(.*)"$/,"$1");
    if (t === "") return null;
    if (/^(true|false)$/i.test(t)) return /^true$/i.test(t);
    if (/^[+-]?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(t)) return Number(t);
    return t;
  };
  return lines.slice(1).map(line => {
    const cols = line.split(",");
    const obj: any = {};
    headers.forEach((h,i) => obj[h] = coerce(cols[i] ?? ""));
    return obj;
  });
}

export async function POST(req: NextRequest) {
  try {
    const form = await req.formData();
    const receivedKeys = Array.from(form.keys()); // 调试信息
    const file = (form.get("file") as File | null) ?? (form.get("csv") as File | null);
    const rawJson = form.get("json") as string | null;

    let payload: any;
    if (rawJson) {
      payload = JSON.parse(rawJson);
    } else if (file) {
      const text = await file.text();
      const arr = parseCsvToJson(text);
      payload = arr.length === 1 ? arr[0] : arr;
    } else {
      return NextResponse.json({ error: "missing file/json", received_keys: receivedKeys }, { status: 400 });
    }

    const upstream = await fetch(`${BASE}/predict`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    const txt = await upstream.text();
    return new NextResponse(txt, {
      status: upstream.status,
      headers: { "Content-Type": upstream.headers.get("Content-Type") ?? "application/json" }
    });
  } catch (e:any) {
    return NextResponse.json({ error: "upstream error", detail: String(e) }, { status: 502 });
  }
}
