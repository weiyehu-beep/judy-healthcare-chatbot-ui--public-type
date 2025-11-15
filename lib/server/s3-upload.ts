import { S3Client, PutObjectCommand, GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
console.log("🔗 LAB_API_URL =", process.env.LAB_API_URL);


const REGION = process.env.AWS_REGION!;
const BUCKET = process.env.S3_BUCKET!;
const PREFIX = (process.env.S3_PREFIX || "").replace(/(^\/|\/$)/g, "");

if (!REGION || !BUCKET) {
  console.warn("[s3-upload] Missing AWS_REGION or S3_BUCKET");
}

const s3 = new S3Client({ region: REGION });

export async function uploadCsvToS3(opts: { file: Blob; filename?: string; kind: "labs" | "clinical" }) {
  const body = Buffer.from(await opts.file.arrayBuffer());
  const safe = (opts.filename || "input.csv").replace(/[^\w.\-]/g, "_");
  const ts = new Date().toISOString().replace(/[:.]/g, "");
  const key = [PREFIX, opts.kind, `${ts}-${safe}`].filter(Boolean).join("/");

  await s3.send(new PutObjectCommand({
    Bucket: BUCKET,
    Key: key,
    Body: body,
    ContentType: "text/csv",
  }));

  const s3_url = `s3://${BUCKET}/${key}`;
  const presigned_url = await getSignedUrl(
    s3,
    new GetObjectCommand({ Bucket: BUCKET, Key: key }),
    { expiresIn: 15 * 60 }
  );

  return { s3_url, presigned_url, bucket: BUCKET, region: REGION, key };
}
