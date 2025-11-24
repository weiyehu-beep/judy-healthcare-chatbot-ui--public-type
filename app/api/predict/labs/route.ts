// app/api/predict/labs/route.ts
import { NextRequest, NextResponse } from "next/server";
import { SageMakerRuntimeClient, InvokeEndpointCommand } from "@aws-sdk/client-sagemaker-runtime";
import { S3Client, GetObjectCommand } from "@aws-sdk/client-s3";

/** ===== 基础配置 ===== */
const REGION = process.env.AWS_REGION || "us-west-1";
const ENDPOINT = process.env.SAGEMAKER_ENDPOINT_CSV || "r-lab-backend-sls-v7csv-endpoint";

const smr = new SageMakerRuntimeClient({ region: REGION });
const s3  = new S3Client({ region: REGION });

/** ===== 小工具 ===== */
function normalizeCsv(text: string) {
  if (text && text.charCodeAt(0) === 0xfeff) text = text.slice(1); // 去 BOM
  return (text || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
}

function parseS3Uri(uri: string) {
  const m = uri.match(/^s3:\/\/([^/]+)\/(.+)$/);
  if (!m) throw new Error(`invalid s3Uri: ${uri}`);
  return { Bucket: m[1], Key: m[2] };
}

async function streamToString(body: any): Promise<string> {
  const chunks: Uint8Array[] = [];
  for await (const chunk of body as AsyncIterable<Uint8Array>) {
    chunks.push(chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk));
  }
  const buf = Buffer.concat(chunks.map(u8 => Buffer.from(u8)));
  return buf.toString("utf8");
}

/** ===== 路由处理 ===== */
export async function POST(req: NextRequest) {
  try {
    let csvText = "";

    const ct = req.headers.get("content-type") || "";

    if (ct.includes("multipart/form-data")) {
      // ------- 表单上传 -------
      const form = await req.formData();
      const file = (form.get("file") as File | null) ?? (form.get("csv") as File | null);
      if (!file) return NextResponse.json({ error: "missing file" }, { status: 400 });
      csvText = normalizeCsv(await file.text());
    } else if (ct.includes("application/json")) {
      // ------- JSON { s3Uri } -------
      const body = await req.json();
      const s3Uri: string | undefined = body?.s3Uri;
      if (!s3Uri) return NextResponse.json({ error: "missing s3Uri in JSON" }, { status: 400 });

      const { Bucket, Key } = parseS3Uri(s3Uri);
      const out = await s3.send(new GetObjectCommand({ Bucket, Key }));
      csvText = normalizeCsv(await streamToString(out.Body as any));
    } else {
      return NextResponse.json(
        { error: "unsupported content-type", detail: ct },
        { status: 415 }
      );
    }

    if (!csvText) return NextResponse.json({ error: "CSV is empty" }, { status: 400 });

    // 调用 SageMaker 端点（text/csv）
    const resp = await smr.send(
      new InvokeEndpointCommand({
        EndpointName: ENDPOINT,
        ContentType: "text/csv",
        Accept: "application/json",
        Body: new TextEncoder().encode(csvText),
      })
    );

    const outText = Buffer.from(resp.Body as Uint8Array).toString("utf8");
    try {
      return NextResponse.json(JSON.parse(outText), { status: 200 });
    } catch {
      return new NextResponse(outText, { status: 200, headers: { "Content-Type": "application/json" } });
    }
  } catch (e: any) {
    return NextResponse.json(
      { error: "sagemaker invoke failed", detail: e?.message || String(e) },
      { status: 502 }
    );
  }
}
