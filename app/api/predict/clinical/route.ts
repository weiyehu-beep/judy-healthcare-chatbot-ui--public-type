// app/api/predict/clinical/route.ts
import { NextRequest, NextResponse } from "next/server";
import {
  SageMakerRuntimeClient,
  InvokeEndpointCommand
} from "@aws-sdk/client-sagemaker-runtime";

export const runtime = "nodejs";

/* ---------- SageMaker config ---------- */
const REGION = process.env.AWS_REGION || "us-west-1";
// 记得在 .env.local 里配置：CLINICAL_ENDPOINT=r-third-backend-sls-endpoint
const ENDPOINT_NAME =
  process.env.CLINICAL_ENDPOINT || "r-third-backend-sls-endpoint";

const smClient = new SageMakerRuntimeClient({ region: REGION });

/* ---------- CSV helpers ---------- */
function parseCsvToRows(csv: string): string[][] {
  const lines = csv.replace(/\r/g, "").split("\n").filter(Boolean);
  const rows: string[][] = [];
  for (const line of lines) {
    let cur = "";
    let inQ = false;
    const row: string[] = [];
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQ && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQ = !inQ;
        }
      } else if (ch === "," && !inQ) {
        row.push(cur);
        cur = "";
      } else {
        cur += ch;
      }
    }
    row.push(cur);
    rows.push(row);
  }
  return rows;
}

function rowsToObjects(rows: string[][]): any[] {
  if (!rows.length) return [];
  const headers = rows[0].map((h) => h.trim());
  const out: any[] = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r.length || r.every((c) => c.trim() === "")) continue;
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

/* ---------- Route ---------- */
export async function POST(req: NextRequest) {
  try {
    if (!ENDPOINT_NAME) {
      return NextResponse.json(
        { error: "CLINICAL_ENDPOINT not set" },
        { status: 500 }
      );
    }

    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "missing 'file'" }, { status: 400 });
    }

    // 1) 解析 CSV → JSON 数组
    const text = await file.text();
    const rows = parseCsvToRows(text);
    const objs = rowsToObjects(rows);
    if (!objs.length) {
      return NextResponse.json({ error: "empty CSV" }, { status: 400 });
    }

    // 通常只有 1 行，直接取第一条；多行就发整个数组，让 R 自己处理
    const payload = objs.length === 1 ? objs[0] : objs;

    // 2) 调 SageMaker 端点
    const cmd = new InvokeEndpointCommand({
      EndpointName: ENDPOINT_NAME,
      ContentType: "application/json",
      Body: Buffer.from(JSON.stringify(payload))
    });

    const resp = await smClient.send(cmd);
    const bodyText = new TextDecoder("utf-8").decode(
      resp.Body as Uint8Array
    );

    let data: any;
    try {
      data = JSON.parse(bodyText);
    } catch {
      // R 理论上一定给 JSON，这里只是兜底
      return NextResponse.json(
        { error: "non-json from model", raw: bodyText.slice(0, 500) },
        { status: 500 }
      );
    }

    // R 返回的是 [ { prob_pneumonia, prob_normal, threshold, label } ]
    const first = Array.isArray(data) ? data[0] : data;

    return NextResponse.json(first);
  } catch (e: any) {
    return NextResponse.json(
      { error: e?.message || String(e) },
      { status: 500 }
    );
  }
}
