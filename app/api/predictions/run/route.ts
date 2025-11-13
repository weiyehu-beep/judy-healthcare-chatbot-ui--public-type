import { NextResponse } from "next/server";
import { S3Client, GetObjectCommand } from "@aws-sdk/client-s3";
import { SageMakerRuntimeClient, InvokeEndpointCommand } from "@aws-sdk/client-sagemaker-runtime";

const REGION = process.env.AWS_REGION!;
const BUCKET = process.env.S3_BUCKET!;
const ENDPOINT_NAME = process.env.SAGEMAKER_ENDPOINT_NAME!; // 在 .env.local 里配置

// ① S3 客户端
const s3 = new S3Client({ region: REGION });
// ② SageMaker 运行时客户端
const sagemaker = new SageMakerRuntimeClient({ region: REGION });

export async function POST(req: Request) {
  try {
    const { patient_id, model_name, file_key } = await req.json();

    // 从 S3 取文件
    const getCmd = new GetObjectCommand({ Bucket: BUCKET, Key: file_key });
    const fileObj = await s3.send(getCmd);
    const buffer = await fileObj.Body?.transformToByteArray();
    if (!buffer) throw new Error("Failed to read file from S3");

    // 调用 SageMaker 推理端点
    const invokeCmd = new InvokeEndpointCommand({
      EndpointName: ENDPOINT_NAME,
      ContentType: "application/octet-stream",
      Body: buffer,
    });
    const result = await sagemaker.send(invokeCmd);

    // 解析推理返回
    const bodyStr = new TextDecoder().decode(result.Body as Uint8Array);
    let output: any;
    try {
      output = JSON.parse(bodyStr);
    } catch {
      output = { raw: bodyStr };
    }

    console.log("✅ Prediction result:", output);

    return NextResponse.json({
      patient_id,
      model_name,
      file_key,
      output,
    });
  } catch (err: any) {
    console.error("❌ Prediction error:", err);
    return NextResponse.json({ error: err.message || "Prediction failed" }, { status: 500 });
  }
}
