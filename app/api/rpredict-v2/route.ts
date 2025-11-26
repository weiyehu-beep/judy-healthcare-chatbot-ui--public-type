import { NextRequest } from "next/server";
import { parse } from "csv-parse/sync";
import {
  SageMakerRuntimeClient,
  InvokeEndpointCommand,
} from "@aws-sdk/client-sagemaker-runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const REGION = process.env.AWS_REGION || "us-west-1";
const ENDPOINT_NAME =
  process.env.LAB_V2_ENDPOINT_NAME || "r-lab-backend-sls-v2-endpoint";

const smClient = new SageMakerRuntimeClient({ region: REGION });

function json(data: any, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
}

export async function OPTIONS() {
  return new Response(null, {
    status: 200,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
    },
  });
}

export async function POST(req: NextRequest) {
  try {
    const ct = req.headers.get("content-type") || "";
    let payload: any;

    if (ct.includes("multipart/form-data")) {
      // 支持 CSV 上传的分支（和你原来一样）
      const form = await req.formData();
      const file = form.get("file") as File | null;
      if (!file) return json({ error: "No file uploaded" }, 400);
      const buf = Buffer.from(await file.arrayBuffer());
      const rows = parse(buf, {
        columns: true,
        skip_empty_lines: true,
        trim: true,
      }) as any[];
      if (!rows.length) return json({ error: "Empty CSV" }, 400);
      payload = rows.length === 1 ? rows[0] : rows;
    } else {
      try {
        payload = await req.json(); // 直接 JSON 的情况
      } catch {
        return json({ error: "Invalid JSON body" }, 400);
      }
    }

    if (!ENDPOINT_NAME) {
      return json({ error: "LAB_V2_ENDPOINT_NAME not set" }, 500);
    }

    const bodyStr = JSON.stringify(payload);

    const command = new InvokeEndpointCommand({
      EndpointName: ENDPOINT_NAME,
      ContentType: "application/json",
      Body: Buffer.from(bodyStr),
    });

    const resp = await smClient.send(command);

    const bytes = resp.Body as Uint8Array;
    const text = new TextDecoder("utf-8").decode(bytes);

    return new Response(text || "{}", {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  } catch (e: any) {
    console.error("labs v2 invoke error:", e);
    return json({ error: e?.message || "proxy failed" }, 500);
  }
}
