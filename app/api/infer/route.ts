export const runtime = "nodejs";

import { NextRequest, NextResponse } from "next/server";
import { S3Client, GetObjectCommand } from "@aws-sdk/client-s3";
import {
  SageMakerRuntimeClient,
  InvokeEndpointCommand
} from "@aws-sdk/client-sagemaker-runtime";

/** ===== 基本配置（来自 .env） ===== */
const REGION = (process.env.AWS_REGION || "us-west-1").trim();
const ENDPOINT = (process.env.SAGEMAKER_ENDPOINT_NAME || "").trim();

const s3 = new S3Client({ region: REGION });
const smr = new SageMakerRuntimeClient({ region: REGION });

/** ===== 工具函数 ===== */
function parseS3Uri(uri: string) {
  const m = uri.match(/^s3:\/\/([^/]+)\/(.+)$/);
  if (!m) throw new Error(`invalid s3Uri: ${uri}`);
  return { Bucket: m[1], Key: m[2] };
}

async function streamToBuffer(stream: any): Promise<Buffer> {
  if (!stream) return Buffer.alloc(0);

  // WHATWG ReadableStream
  if (typeof stream.getReader === "function") {
    const reader = stream.getReader();
    const chunks: Uint8Array[] = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (typeof value === "string") chunks.push(new TextEncoder().encode(value));
      else if (value instanceof Uint8Array) chunks.push(value);
      else chunks.push(new Uint8Array(value as any));
    }
    return Buffer.concat(chunks);
  }

  // Node stream
  const chunks: Uint8Array[] = [];
  for await (const chunk of stream as AsyncIterable<unknown>) {
    if (typeof chunk === "string") chunks.push(new TextEncoder().encode(chunk));
    else if (chunk instanceof Uint8Array) chunks.push(chunk);
    else chunks.push(new Uint8Array(chunk as any));
  }
  return Buffer.concat(chunks);
}

const toNum = (x: any) => (Number.isFinite(Number(x)) ? Number(x) : undefined);
const to01 = (x: any) => {
  const n = toNum(x);
  if (n == null) return undefined;
  return n > 1 ? n / 100 : n;
};

function getCI<T = any>(obj: any, ...names: string[]): T | undefined {
  if (!obj || typeof obj !== "object") return undefined;
  const map = new Map<string, string>();
  for (const k of Object.keys(obj)) map.set(k.toLowerCase().replace(/[_\s]/g, ""), k);
  for (const n of names) {
    const key = map.get(n.toLowerCase().replace(/[_\s]/g, ""));
    if (key != null) return (obj as any)[key];
  }
  return undefined;
}

/** ===== 解析字符串（兜底） ===== */
function parseFromString(s: string) {
  const S = s.replace(/％/g, "%");
  const take = (re: RegExp) => {
    const m = S.match(re);
    return m ? to01(m[1]) : undefined;
  };
  // P[...] 或 KV
  let pneu = take(/P\[\s*PNEUMONIA\s*\]\s*[:=]\s*([0-9]*\.?[0-9]+)\s*%?/i);
  let norm = take(/P\[\s*NORMAL\s*\]\s*[:=]\s*([0-9]*\.?[0-9]+)\s*%?/i);
  if (pneu == null) pneu = take(/\bPNEUMONIA\b\s*[:=]\s*([0-9]*\.?[0-9]+)\s*%?/i);
  if (norm == null) norm = take(/\bNORMAL\b\s*[:=]\s*([0-9]*\.?[0-9]+)\s*%?/i);

  let thr = take(/THRESH[OLD]*[^0-9\-+eE]*([0-9]*\.?[0-9]+)\s*%?/i);
  if (thr == null) thr = take(/阈值[^0-9\-+eE]*([0-9]*\.?[0-9]+)\s*%?/i);

  return {
    probabilities:
      pneu != null || norm != null
        ? {
            PNEUMONIA: pneu != null ? pneu : 1 - (norm || 0),
            NORMAL: norm != null ? norm : 1 - (pneu || 0)
          }
        : undefined,
    threshold: thr ?? undefined
  };
}

/** ===== 归一化到 {label, score, probabilities, threshold} ===== */
function normalize(raw: any) {
  let label: string | undefined;
  let score: number | undefined;
  let threshold: number | undefined;
  let probabilities:
    | { PNEUMONIA: number; NORMAL: number }
    | undefined;

  const layers = [raw, raw?.result, raw?.output, raw?.data, raw?.prediction, raw?.inference].filter(Boolean);

  for (const x of layers) {
    // 情况 A：字符串
    if (typeof x === "string") {
      const r = parseFromString(x);
      if (!probabilities && r.probabilities) probabilities = r.probabilities;
      if (threshold == null && r.threshold != null) threshold = r.threshold;
      continue;
    }

    // 情况 B：对象
    if (x && typeof x === "object") {
      // 1) 标准 probabilities
      if (!probabilities && x.probabilities && typeof x.probabilities === "object") {
        const P = to01(getCI(x.probabilities, "PNEUMONIA", "pneumonia"));
        const N = to01(getCI(x.probabilities, "NORMAL", "normal"));
        if (P != null && N != null) probabilities = { PNEUMONIA: P, NORMAL: N };
        else if (P != null) probabilities = { PNEUMONIA: P, NORMAL: 1 - P };
        else if (N != null) probabilities = { PNEUMONIA: 1 - N, NORMAL: N };
      }

      // 2) 你的模型：prob_normal / prob_pneumonia
      if (!probabilities) {
        const pP = to01(getCI(x, "prob_pneumonia", "pneumonia_prob", "probpneumonia"));
        const pN = to01(getCI(x, "prob_normal", "normal_prob", "probnormal"));
        if (pP != null && pN != null) probabilities = { PNEUMONIA: pP, NORMAL: pN };
        else if (pP != null) probabilities = { PNEUMONIA: pP, NORMAL: 1 - pP };
        else if (pN != null) probabilities = { PNEUMONIA: 1 - pN, NORMAL: pN };
        if (pP != null && score == null) score = pP;
      }

      // 3) label/score/threshold
      if (!label) label = getCI(x, "label", "prediction", "pred", "class", "category");
      if (score == null) score = to01(getCI(x, "score", "confidence", "probability", "p"));
      if (threshold == null) threshold = to01(getCI(x, "threshold", "thresh", "cutoff", "decisionthreshold", "阈值"));

      // 4) 扫描字符串字段（万一包在字符串里）
      if (!probabilities) {
        for (const v of Object.values(x)) {
          if (typeof v === "string") {
            const r = parseFromString(v);
            if (!probabilities && r.probabilities) probabilities = r.probabilities;
            if (threshold == null && r.threshold != null) threshold = r.threshold;
          }
        }
      }
    }
  }

  if (!probabilities && label && score != null) {
    if (String(label).toUpperCase() === "PNEUMONIA" || label === "肺炎")
      probabilities = { PNEUMONIA: score, NORMAL: 1 - score };
    else if (String(label).toUpperCase() === "NORMAL" || label === "正常")
      probabilities = { PNEUMONIA: 1 - score, NORMAL: score };
  }

  if (threshold == null) threshold = 0.76;

  return { label, score, probabilities, threshold };
}

/** ===== 路由 ===== */
export async function POST(req: NextRequest) {
  try {
    const { s3Uri, rawOnly } = await req.json();
    if (!s3Uri) return NextResponse.json({ error: "s3Uri required" }, { status: 400 });
    if (!ENDPOINT) return NextResponse.json({ error: "SAGEMAKER_ENDPOINT_NAME not set" }, { status: 500 });

    const { Bucket, Key } = parseS3Uri(s3Uri);
    const obj = await s3.send(new GetObjectCommand({ Bucket, Key }));
    const buf = await streamToBuffer(obj.Body as any);
    if (!buf?.length) return NextResponse.json({ error: "empty image from S3" }, { status: 502 });

    const payload = JSON.stringify({ image_base64: buf.toString("base64") });
    const resp = await smr.send(new InvokeEndpointCommand({
      EndpointName: ENDPOINT,
      Body: new TextEncoder().encode(payload),
      ContentType: "application/json",
      Accept: "application/json"
    }));

    const text = new TextDecoder().decode((resp.Body as Uint8Array) || new Uint8Array());
    let raw: any; try { raw = JSON.parse(text); } catch { raw = text; }

    // —— 直出原文模式 —— //
    if (rawOnly) {
      return NextResponse.json({
        ok: true,
        mode: "raw",
        region: REGION,
        endpoint: ENDPOINT,
        contentType: resp.ContentType || null,
        rawText: typeof raw === "string" ? raw : JSON.stringify(raw),
        raw
      });
    }

    // —— 解析模式（失败也返回原文） —— //
    const n = normalize(raw);
    if (!n.probabilities) {
      return NextResponse.json({ warning: "unparsed", raw, rawText: text });
    }
    return NextResponse.json({
      label:
        n.label ??
        (n.probabilities.PNEUMONIA >= n.probabilities.NORMAL ? "PNEUMONIA" : "NORMAL"),
      score: n.score ?? n.probabilities.PNEUMONIA,
      probabilities: n.probabilities,
      threshold: n.threshold,
      raw
    });
  } catch (err: any) {
    console.error("infer error:", err);
    return NextResponse.json({ error: err?.message || String(err) }, { status: 500 });
  }
}

export async function GET() {
  return NextResponse.json({
    ok: true,
    region: REGION,
    endpoint: ENDPOINT,
    expects: "POST { s3Uri, rawOnly? }"
  });
}
