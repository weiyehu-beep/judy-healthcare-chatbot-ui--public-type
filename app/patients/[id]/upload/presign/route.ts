import { NextResponse } from "next/server";
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

const REGION = process.env.AWS_REGION!;
const BUCKET = process.env.S3_BUCKET!;

export async function POST(req: Request, { params }: { params: { id: string } }) {
  const { model_name, filename, contentType } = await req.json();

  const timestamp = new Date().toISOString().replace(/[:.]/g, "");
  const key = `${params.id}/${model_name}/${timestamp}-${filename}`;

  const s3 = new S3Client({ region: REGION });
  const command = new PutObjectCommand({
    Bucket: BUCKET,
    Key: key,
    ContentType: contentType || "application/octet-stream",
  });

  const url = await getSignedUrl(s3, command, { expiresIn: 300 });
  return NextResponse.json({ url, key, bucket: BUCKET });
}
