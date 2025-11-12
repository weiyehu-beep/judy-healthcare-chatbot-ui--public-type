import { NextResponse } from "next/server";
import { supabase } from "@/lib/db"; // 使用你已经创建的 Supabase 客户端

export async function POST(req: Request) {
  const { patient_code, name, dob } = await req.json();

  // 1️⃣ 检查是否已存在该病人
  const { data: existing, error: existError } = await supabase
    .from("patients")
    .select("*")
    .eq("patient_code", patient_code)
    .maybeSingle();

  if (existError) {
    console.error("❌ Supabase query error:", existError.message);
    return NextResponse.json({ error: existError.message }, { status: 500 });
  }

  if (existing) {
    console.log("ℹ️ Patient already exists:", existing);
    return NextResponse.json(existing);
  }

  // 2️⃣ 插入新病人
  const { data, error } = await supabase
    .from("patients")
    .insert([{ patient_code, name, dob }])
    .select()
    .maybeSingle();

  if (error) {
    console.error("❌ Supabase insert error:", error.message);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  console.log("✅ Created patient:", data);
  return NextResponse.json(data);
}
