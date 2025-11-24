// app/api/infer/route.ts
export const runtime = "nodejs";

import { NextRequest, NextResponse } from "next/server";
import { S3Client, GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { SageMakerRuntimeClient, InvokeEndpointCommand } from "@aws-sdk/client-sagemaker-runtime";

/** ===== 环境配置（都可用 .env.local 覆盖）===== */
const REGION = (process.env.AWS_REGION || "us-west-1").trim();

// SageMaker 端点（图像 / CSV 分开配置；CSV 可不配，用 R_BACKEND_URL 走你自建 R）
const ENDPOINT_IMAGE = (process.env.SAGEMAKER_ENDPOINT_IMAGE || process.env.SAGEMAKER_ENDPOINT_NAME || "").trim();
const ENDPOINT_CSV   = (process.env.SAGEMAKER_ENDPOINT_CSV || "").trim();

// 你自建 R 服务的根地址（例如 http://localhost:8080 或 API 网关 URL）
// 配了它，CSV 会优先走你自己的 R /predict
const R_BACKEND_URL  = (process.env.R_BACKEND_URL || "").replace(/\/+$/,"");

// S3：保存 CSV 的桶与目录（仅在 CSV->R_BACKEND_URL 路径下会保存一份）
const S3_BUCKET_DEFAULT = (process.env.S3_BUCKET || "capstone-pneumonia").trim();
const S3_BUCKET_CSV     = (process.env.S3_BUCKET_CSV || S3_BUCKET_DEFAULT).trim();
const S3_PREFIX_CSV     = (process.env.S3_PREFIX_CSV || "csv-uploads").replace(/\/+$/,"");

const s3  = new S3Client({ region: REGION });
const smr = new SageMakerRuntimeClient({ region: REGION });

/** ===== 工具函数 ===== */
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
  // 去除 UTF-8 BOM
  if (txt.charCodeAt(0) === 0xfeff) txt = txt.slice(1);
  // 统一换行
  txt = txt.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  return txt.trim();
}

// 轻量 CSV→JSON（逗号分隔、无复杂引号转义；满足你当前样例）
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

/** 读取请求体为字节：
 * - multipart/form-data：字段名需为 "file"
 * - application/json：{ s3Uri: "s3://..." }
 */
async function readBodyAsUint8(req: NextRequest): Promise<Uint8Array> {
  const ctype = req.headers.get("content-type") || "";

  if (ctype.includes("multipart/form-data")) {
    const form = await req.formData();
    const file = form.get("file") as File | null;
    if (!file) throw new Error("No file provided");
    const ab = await file.arrayBuffer();
    return new Uint8Array(ab);
  }

  if (ctype.includes("application/json")) {
    const body = await req.json().catch(() => ({} as any));
    const s3Uri = body?.s3Uri as string | undefined;
    if (!s3Uri) throw new Error("s3Uri required in JSON body");
    const { Bucket, Key } = parseS3Uri(s3Uri);
    const obj = await s3.send(new GetObjectCommand({ Bucket, Key }));
    const u8 = await streamToUint8(obj.Body as any);
    if (!u8.byteLength) throw new Error("empty object from S3");
    return u8;
  }

  throw new Error(`Unsupported Content-Type: ${ctype}`);
}

/** ===== 路由 ===== */
export async function POST(req: NextRequest) {
  const type = (new URL(req.url).searchParams.get("type") || "image") as "image" | "csv";

  try {
    // ---------- CSV 优先走 R 后端（如果配置了 R_BACKEND_URL） ----------
    if (type === "csv" && R_BACKEND_URL) {
      // 1) 拿到 CSV 字节 → 规范文本
      const u8 = await readBodyAsUint8(req);
      const csvText = normalizeCsvText(u8);
      if (!csvText) return NextResponse.json({ ok:false, error: "CSV is empty" }, { status: 400 });

      // 2) 可选：保存一份到 S3
      let savedCsvS3Uri: string | null = null;
      if (S3_BUCKET_CSV) {
        const key = `${S3_PREFIX_CSV}/${Date.now()}.csv`;
        await s3.send(new PutObjectCommand({
          Bucket: S3_BUCKET_CSV,
          Key: key,
          Body: new TextEncoder().encode(csvText),
          ContentType: "text/csv"
        }));
        savedCsvS3Uri = `s3://${S3_BUCKET_CSV}/${key}`;
      }

      // 3) CSV 转 JSON（R /predict 预期 JSON）
      const rows = csvToJson(csvText);
      const payload = rows.length === 1 ? rows[0] : rows;

      // 4) 调 R /predict
      const rResp = await fetch(`${R_BACKEND_URL}/predict`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload)
      });

      const rText = await rResp.text();
      let parsed: any; try { parsed = JSON.parse(rText); } catch { parsed = rText; }

      if (!rResp.ok) {
        return NextResponse.json(
          { ok:false, backend:"R", status:rResp.status, s3:savedCsvS3Uri, error: parsed },
          { status: 502 }
        );
      }

      return NextResponse.json({
        ok: true,
        backend: "R",
        s3: savedCsvS3Uri,
        data: parsed
      });
    }

    // ---------- 否则走 SageMaker ----------
    if (type === "csv" && !ENDPOINT_CSV && !R_BACKEND_URL) {
      return NextResponse.json({ ok:false, error: "CSV backend missing: set R_BACKEND_URL or SAGEMAKER_ENDPOINT_CSV" }, { status: 500 });
    }
    if (type === "image" && !ENDPOINT_IMAGE) {
      return NextResponse.json({ ok:false, error: "SAGEMAKER_ENDPOINT_IMAGE not set" }, { status: 500 });
    }

    const u8 = await readBodyAsUint8(req);

    let invokeBody: Uint8Array;
    let contentType: string;
    const endpointName = type === "csv" ? ENDPOINT_CSV : ENDPOINT_IMAGE;

    if (type === "image") {
      // 根据你的图像端点协议，示例：JSON { image_base64 }
      const payload = JSON.stringify({ image_base64: Buffer.from(u8).toString("base64") });
      invokeBody = new TextEncoder().encode(payload);
      contentType = "application/json";
    } else {
      // CSV：直接转发字节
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

    return NextResponse.json(
      parsed
    );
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
    csvEndpoint: ENDPOINT_CSV || (R_BACKEND_URL ? "R_BACKEND_URL" : null),
    rBackendUrl: R_BACKEND_URL || null,
    csvBucket: S3_BUCKET_CSV,
    csvPrefix: S3_PREFIX_CSV,
    expects: "POST ?type=image|csv with multipart(file) OR JSON { s3Uri }"
  });
}
