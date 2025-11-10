// app/api/infer/route.ts
export const runtime = "nodejs";

import { NextRequest, NextResponse } from "next/server";
import { S3Client, GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { SageMakerRuntimeClient, InvokeEndpointCommand } from "@aws-sdk/client-sagemaker-runtime";

/** ===== 基本配置 ===== */
const REGION = (process.env.AWS_REGION || "us-west-1").trim();
const ENDPOINT_IMAGE = (process.env.SAGEMAKER_ENDPOINT_IMAGE || process.env.SAGEMAKER_ENDPOINT_NAME || "").trim();
const ENDPOINT_CSV   = (process.env.SAGEMAKER_ENDPOINT_CSV || "").trim();
const R_BACKEND_URL  = (process.env.R_BACKEND_URL || "").replace(/\/+$/,"");

const S3_BUCKET_DEFAULT = (process.env.S3_BUCKET || "capstone-pneumonia").trim();
const S3_BUCKET_CSV     = (process.env.S3_BUCKET_CSV || S3_BUCKET_DEFAULT).trim();
const S3_PREFIX_CSV     = (process.env.S3_PREFIX_CSV || "csv-uploads").replace(/\/+$/,"");

const s3  = new S3Client({ region: REGION });
const smr = new SageMakerRuntimeClient({ region: REGION });

/** ===== 工具 ===== */
function parseS3Uri(uri: string) {
  const m = uri.match(/^s3:\/\/([^/]+)\/(.+)$/);
  if (!m) throw new Error(`invalid s3Uri: ${uri}`);
  return { Bucket: m[1], Key: m[2] };
}

async function streamToUint8(stream: any): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  for await (const chunk of stream as AsyncIterable<any>) {
    if (typeof chunk === "string") chunks.push(new TextEncoder().encode(chunk));
    else if (chunk instanceof Uint8Array) chunks.push(chunk);
    else chunks.push(new Uint8Array(chunk));
  }
  let total = 0; for (const c of chunks) total += c.byteLength;
  const out = new Uint8Array(total);
  let off = 0; for (const c of chunks) { out.set(c, off); off += c.byteLength; }
  return out;
}

function normalizeCsvText(u8: Uint8Array): string {
  let txt = new TextDecoder().decode(u8);
  if (txt.charCodeAt(0) === 0xfeff) txt = txt.slice(1);     // 去 BOM
  txt = txt.replace(/\r\n/g, "\n").replace(/\r/g, "\n");    // 统一换行
  return txt.trim();
}

// 简单 CSV 解析：逗号分隔、无引号复杂转义，满足你当前样例
function csvToJson(csv: string): any[] {
  const lines = csv.split("\n").filter(Boolean);
  if (lines.length === 0) return [];
  const headers = lines[0].split(",").map(h => h.trim());

  const parseVal = (v: string) => {
    const s = v?.trim?.() ?? "";
    if (/^(true|false)$/i.test(s)) return /^true$/i.test(s);
    if (s === "" || s.toLowerCase() === "null") return null;
    if (!isNaN(Number(s))) return Number(s);
    return s;
    };

  const rows: any[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(",");
    if (cols.length === 1 && cols[0].trim() === "") continue;
    const obj: any = {};
    for (let j = 0; j < headers.length; j++) {
      obj[headers[j]] = parseVal(cols[j] ?? "");
    }
    rows.push(obj);
  }
  return rows;
}

async function readBodyAsUint8(req: NextRequest, type: "image" | "csv"): Promise<Uint8Array> {
  if (req.headers.get("content-type")?.includes("multipart/form-data")) {
    const form = await req.formData();
    const file = form.get("file") as File | null;
    if (!file) throw new Error("No file provided");
    const ab = await file.arrayBuffer();
    return new Uint8Array(ab);
  } else {
    const { s3Uri } = await req.json();
    if (!s3Uri) throw new Error("s3Uri required");
    const { Bucket, Key } = parseS3Uri(s3Uri);
    const obj = await s3.send(new GetObjectCommand({ Bucket, Key }));
    const u8 = await streamToUint8(obj.Body as any);
    if (!u8.byteLength) throw new Error("empty object from S3");
    return u8;
  }
}

/** ===== 路由 ===== */
export async function POST(req: NextRequest) {
  const type = (new URL(req.url).searchParams.get("type") || "image") as "image" | "csv";

  try {
    // ---------------- CSV：保存到 S3 → 转发 R ----------------
    if (type === "csv" && R_BACKEND_URL) {
      // 1) 读取上传的 CSV 字节，并规范文本
      const u8 = await readBodyAsUint8(req, "csv");
      const csvText = normalizeCsvText(u8);
      if (!csvText) return NextResponse.json({ ok:false, error: "CSV is empty" }, { status: 400 });

      // 2) 保存 CSV 到 S3（单独的桶/目录）
      if (!S3_BUCKET_CSV) {
        return NextResponse.json({ ok:false, error: "S3 bucket for CSV not configured" }, { status: 500 });
      }
      const key = `${S3_PREFIX_CSV}/${Date.now()}.csv`;
      await s3.send(new PutObjectCommand({
        Bucket: S3_BUCKET_CSV,
        Key: key,
        Body: new TextEncoder().encode(csvText), // 以规范后的 UTF-8 文本保存
        ContentType: "text/csv"
      }));
      const savedCsvS3Uri = `s3://${S3_BUCKET_CSV}/${key}`;

      // 3) 转 JSON 后调用 R /predict
      const rows = csvToJson(csvText);
      const payload = rows.length === 1 ? rows[0] : rows;

      const rResp = await fetch(`${R_BACKEND_URL}/predict`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload)
      });

      const rText = await rResp.text();
      let parsed: any; try { parsed = JSON.parse(rText); } catch { parsed = rText; }

      if (!rResp.ok) {
        return NextResponse.json(
          { ok:false, backend:"R", status:rResp.status, savedCsvS3Uri, error: parsed },
          { status: 500 }
        );
      }

      return NextResponse.json({
        ok: true,
        backend: "R",
        savedCsvS3Uri,
        raw: parsed
      });
    }

    // ---------------- CSV（无 R_BACKEND_URL）或 图片：走 SageMaker ----------------
    if (type === "csv" && !ENDPOINT_CSV && !R_BACKEND_URL) {
      return NextResponse.json({ ok:false, error: "CSV backend missing: set R_BACKEND_URL or SAGEMAKER_ENDPOINT_CSV" }, { status: 500 });
    }
    if (type === "image" && !ENDPOINT_IMAGE) {
      return NextResponse.json({ ok:false, error: "SAGEMAKER_ENDPOINT_IMAGE not set" }, { status: 500 });
    }

    const u8 = await readBodyAsUint8(req, type);

    let invokeBody: Uint8Array;
    let contentType: string;
    const endpointName = type === "csv" ? ENDPOINT_CSV : ENDPOINT_IMAGE;

    if (type === "image") {
      // 你的图像端点协议：JSON { image_base64 }
      const payload = JSON.stringify({ image_base64: Buffer.from(u8).toString("base64") });
      invokeBody = new TextEncoder().encode(payload);
      contentType = "application/json";
    } else {
      // CSV 直接字节（当你未来配置了 SAGEMAKER_ENDPOINT_CSV 时）
      invokeBody = u8;
      contentType = "text/csv";
    }

    const resp = await smr.send(new InvokeEndpointCommand({
      EndpointName: endpointName,
      Body: invokeBody,
      ContentType: contentType,
      Accept: "application/json, text/plain, text/csv"
    }));

    const rawBuf = Buffer.from(resp.Body as Uint8Array);
    const text   = rawBuf.toString("utf8");
    let parsed: any; try { parsed = JSON.parse(text); } catch { parsed = text; }

    return NextResponse.json({
      ok: true,
      backend: "sagemaker",
      type,
      region: REGION,
      endpoint: endpointName,
      requestId: (resp as any)?.$metadata?.requestId,
      raw: parsed
    });
  } catch (err: any) {
    return NextResponse.json(
      {
        ok:false,
        type,
        error: err?.message || String(err),
        statusCode: err?.$metadata?.httpStatusCode || 500,
        requestId: err?.$metadata?.requestId || err?.requestId || null
      },
      { status: 500 }
    );
  }
}

export async function GET() {
  return NextResponse.json({
    ok: true,
    region: REGION,
    imageEndpoint: ENDPOINT_IMAGE || null,
    csvEndpoint: ENDPOINT_CSV || null,
    rBackendUrl: R_BACKEND_URL || null,
    csvBucket: S3_BUCKET_CSV,
    csvPrefix: S3_PREFIX_CSV,
    expects: "POST ?type=image|csv with multipart(file) OR JSON { s3Uri }"
  });
}
