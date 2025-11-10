// app/api/s3-presign/route.ts
export const runtime = "nodejs";

import { NextRequest, NextResponse } from "next/server";
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

/** ========= 环境变量 ========= */
const REGION = (process.env.AWS_REGION || "us-west-1").trim();
const BUCKET = (process.env.S3_BUCKET || "capstone-pneumonia").trim();

// 同桶分目录：可在 .env.local 中改名
const PREFIX_IMAGES = (process.env.S3_PREFIX_IMAGES || "xray-uploads").replace(/\/+$/,"");
const PREFIX_CSV    = (process.env.S3_PREFIX_CSV || "csv-uploads").replace(/\/+$/,"");

const s3 = new S3Client({ region: REGION });

/** 根据 kind / contentType / 扩展名判定是否为 CSV */
function isCsvKind(kind?: string | null, contentType?: string | null, filename?: string | null) {
  if (kind && kind.toLowerCase() === "csv") return true;
  if (contentType && /(^text\/csv|\+csv$)/i.test(contentType)) return true;
  if (filename && /\.csv$/i.test(filename)) return true;
  return false;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const filename: string | undefined = body?.filename;
    const kind: string | undefined = body?.kind; // "image" | "csv"（推荐传）
    let contentType: string = body?.contentType || "";

    if (!filename) {
      return NextResponse.json({ error: "filename required" }, { status: 400 });
    }
    if (!BUCKET) {
      return NextResponse.json({ error: "S3_BUCKET is empty" }, { status: 500 });
    }

    // 判定类型 & 前缀
    const csv = isCsvKind(kind, contentType, filename);
    const prefix = csv ? PREFIX_CSV : PREFIX_IMAGES;

    // 若没传 contentType，给合理默认
    if (!contentType) {
      if (csv) contentType = "text/csv";
      else if (/\.(png)$/i.test(filename)) contentType = "image/png";
      else if (/\.(jpg|jpeg)$/i.test(filename)) contentType = "image/jpeg";
      else contentType = "application/octet-stream";
    }

    const key = `${prefix}/${Date.now()}-${filename}`;

    const url = await getSignedUrl(
      s3,
      new PutObjectCommand({
        Bucket: BUCKET,
        Key: key,
        ContentType: contentType
      }),
      { expiresIn: 60 } // 链接有效期（秒）
    );

    return NextResponse.json({
      url,
      key,
      s3Uri: `s3://${BUCKET}/${key}`,
      debug: { region: REGION, bucket: BUCKET, prefix, isCSV: csv, contentType }
    });
  } catch (e: any) {
    console.error("[s3-presign:POST] error:", e);
    return NextResponse.json(
      { error: e?.message || "presign failed" },
      { status: 500 }
    );
  }
}

export async function GET() {
  // 便于快速自检
  return NextResponse.json({
    ok: true,
    region: REGION,
    bucket: BUCKET,
    prefixes: { images: PREFIX_IMAGES, csv: PREFIX_CSV },
    envSeen: {
      AWS_REGION: process.env.AWS_REGION ?? null,
      S3_BUCKET: process.env.S3_BUCKET ?? null,
      S3_PREFIX_IMAGES: process.env.S3_PREFIX_IMAGES ?? null,
      S3_PREFIX_CSV: process.env.S3_PREFIX_CSV ?? null
    }
  });
}
