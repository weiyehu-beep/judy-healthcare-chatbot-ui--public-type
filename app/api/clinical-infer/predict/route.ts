// app/api/clinical-infer/predict/route.ts
export const runtime = "nodejs"; // 很关键：不要用 edge

import { NextRequest, NextResponse } from "next/server";
import {
  SageMakerRuntimeClient,
  InvokeEndpointCommand
} from "@aws-sdk/client-sagemaker-runtime";

// 从 env 读取区域和端点名（必须存在）
const REGION = process.env.AWS_REGION || "us-west-1";
const ENDPOINT = process.env.CLINICAL_ENDPOINT_NAME || "";

const sm = new SageMakerRuntimeClient({ region: REGION });

// 健康检查（GET 打开这个 URL 不再 405）
export async function GET() {
  return NextResponse.json({
    ok: true,
    region: REGION,
    endpoint: ENDPOINT || null,
    // 只显示是否存在，避免泄露
    hasAccessKey: !!process.env.AWS_ACCESS_KEY_ID || !!process.env.AWS_PROFILE,
    note: "Use POST with JSON body to invoke SageMaker."
  });
}

export async function POST(req: NextRequest) {
  try {
    if (!ENDPOINT) {
      return NextResponse.json(
        { error: "CLINICAL_ENDPOINT_NAME not set" },
        { status: 500 }
      );
    }

    // 直接透传 JSON
    const bodyText = await req.text();
    // 可选：快速校验 JSON
    try { JSON.parse(bodyText); } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }

    const out = await sm.send(
      new InvokeEndpointCommand({
        EndpointName: ENDPOINT,
        ContentType: "application/json",
        Accept: "application/json",
        Body: new TextEncoder().encode(bodyText)
      })
    );

    const respText = Buffer.from(out.Body as Uint8Array).toString("utf-8");
    // 尝试以 JSON 返回；失败就原样文本
    try {
      return new NextResponse(respText, {
        status: 200,
        headers: { "content-type": "application/json" }
      });
    } catch {
      return new NextResponse(respText, { status: 200 });
    }
  } catch (e: any) {
    // 把 SageMaker 的错误信息带回来，便于你在 Network 面板看
    const status = e?.$metadata?.httpStatusCode || 500;
    const msg = e?.message || String(e);
    const reqId = e?.$metadata?.requestId || e?.requestId || null;
    return NextResponse.json(
      { error: msg, requestId: reqId, where: "clinical-infer proxy" },
      { status }
    );
  }
}
