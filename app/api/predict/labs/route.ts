// app/api/predict/labs/route.ts
import { NextRequest, NextResponse } from "next/server";

const BASE = process.env.LAB_API_URL || "http://127.0.0.1:8000"; // .env.local 里配置 LAB_API_URL

// 列名兼容：把老名字映射成后端需要的名字
const headerAliases: Record<string, string> = {
  legionella_UA_pos: "legionella_urinary_antigen_pos",
};

function parseCsvToJson(text: string) {
  const lines = text.replace(/\r/g, "").split("\n").filter(Boolean);
  if (!lines.length) return [];

  const rawHeaders = lines[0].split(",").map(s => s.trim());
  const headers = rawHeaders.map(h => headerAliases[h] ?? h);

  const coerce = (v: string) => {
    const t = (v ?? "").trim().replace(/^"(.*)"$/, "$1");
    if (t === "") return null;
    if (/^(true|false)$/i.test(t)) return /^true$/i.test(t);
    if (/^[+-]?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(t)) return Number(t);
    return t;
  };

  return lines.slice(1).map(line => {
    const cols = line.split(",");
    const obj: Record<string, any> = {};
    headers.forEach((h, i) => (obj[h] = coerce(cols[i] ?? "")));
    return obj;
  });
}

export async function POST(req: NextRequest) {
  try {
    const form = await req.formData();

    // 只认 file；如果你一定要用 csv，把下一行改成 form.get("csv")
    const file = form.get("file") as File | null;
    if (!file) {
      const keys = Array.from(form.keys());
      return NextResponse.json(
        { error: "missing file/json", received_keys: keys },
        { status: 400 }
      );
    }

    const text = await file.text();
    const arr = parseCsvToJson(text);
    const payload = arr.length === 1 ? arr[0] : arr;

    const r = await fetch(`${BASE}/predict`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    const bodyText = await r.text();
    return new NextResponse(bodyText, {
      status: r.status,
      headers: {
        "Content-Type": r.headers.get("Content-Type") ?? "application/json",
      },
    });
  } catch (e: any) {
    return NextResponse.json(
      { error: "upstream error", detail: String(e) },
      { status: 502 }
    );
  }
}
