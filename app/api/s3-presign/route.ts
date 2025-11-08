export const runtime = "nodejs";

import { NextRequest, NextResponse } from "next/server";
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

// 统一用常量，包含兜底值，并且 .trim() 防止 env 里有不可见空格
const REGION = (process.env.AWS_REGION || "us-west-1").trim();
const BUCKET = (process.env.S3_BUCKET || "capstone-pneumonia").trim();

const s3 = new S3Client({ region: REGION });

export async function POST(req: NextRequest) {
  try {
    const { filename, contentType = "image/jpeg" } = await req.json();
    if (!filename) {
      return NextResponse.json({ error: "filename required" }, { status: 400 });
    }

    // 强 log：看 dev 终端
    console.log("[s3-presign:POST]", { cwd: process.cwd(), REGION, BUCKET });

    if (!BUCKET) {
      return NextResponse.json({ error: "bucket is empty" }, { status: 500 });
    }

    const key = `uploads/${Date.now()}-${filename}`;

    const url = await getSignedUrl(
      s3,
      new PutObjectCommand({ Bucket: BUCKET, Key: key, ContentType: contentType }),
      { expiresIn: 60 }
    );

    return NextResponse.json({
      url,
      key,
      s3Uri: `s3://${BUCKET}/${key}`,
      debug: { REGION, BUCKET },
    });
  } catch (e: any) {
    console.error("[s3-presign:POST] error", e);
    return NextResponse.json({ error: e?.message || "presign failed" }, { status: 500 });
  }
}

export async function GET() {
  // 便于你在浏览器直接看到当前服务端读取到的值
  return NextResponse.json({
    ok: true,
    cwd: process.cwd(),
    region: REGION,
    bucket: BUCKET,
    // 仅调试：显示是否存在 .env.local 的“常见变量”
    envSeen: {
      AWS_REGION: process.env.AWS_REGION ?? null,
      S3_BUCKET: process.env.S3_BUCKET ?? null,
      SAGEMAKER_ENDPOINT_NAME: process.env.SAGEMAKER_ENDPOINT_NAME ?? null
    }
  });
}
