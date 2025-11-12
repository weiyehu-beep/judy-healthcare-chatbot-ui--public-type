import { NextResponse } from "next/server";
import { S3Client, ListObjectsV2Command, GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

const REGION = process.env.AWS_REGION!;
const BUCKET = process.env.S3_BUCKET!;

export async function GET(_: Request, { params }: { params: { id: string } }) {
  const s3 = new S3Client({ region: REGION });

  const list = await s3.send(new ListObjectsV2Command({
    Bucket: BUCKET,
    Prefix: `${params.id}/`,
  }));

  const items = await Promise.all(
    (list.Contents || [])
      .filter((obj) => obj.Key && !obj.Key.endsWith("/"))
      .map(async (obj) => {
        const get = new GetObjectCommand({ Bucket: BUCKET, Key: obj.Key! });
        const url = await getSignedUrl(s3, get, { expiresIn: 300 });
        return { key: obj.Key!, url };
      })
  );

  return NextResponse.json(items);
}
