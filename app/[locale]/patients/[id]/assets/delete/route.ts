import { NextResponse } from "next/server";
import { S3Client, DeleteObjectsCommand } from "@aws-sdk/client-s3";

const REGION = process.env.AWS_REGION!;
const BUCKET = process.env.S3_BUCKET!;

const s3 = new S3Client({ region: REGION });

export async function POST(req: Request, { params }: { params: { id: string } }) {
  try {
    const { keys } = await req.json() as { keys: string[] };
    if (!Array.isArray(keys) || keys.length === 0) {
      return NextResponse.json({ error: "keys required" }, { status: 400 });
    }

    const cmd = new DeleteObjectsCommand({
      Bucket: BUCKET,
      Delete: { Objects: keys.map(Key => ({ Key })) }
    });
    await s3.send(cmd);

    return NextResponse.json({ ok: true, deleted: keys.length });
  } catch (e: any) {
    console.error("delete error:", e);
    return NextResponse.json({ error: e.message || "delete failed" }, { status: 500 });
  }
}
