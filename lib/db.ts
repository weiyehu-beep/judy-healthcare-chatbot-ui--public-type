// lib/db.ts
import { createClient } from "@supabase/supabase-js";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY!; // service key, 仅用于 server 端

export const supabase = createClient(supabaseUrl, supabaseKey);

// 简单封装一个 sql() 函数，让之前的 API route.ts 可以正常运行
export async function sql(strings: TemplateStringsArray, ...values: any[]) {
  console.log("⚙️ Supabase 模拟 SQL 调用：", strings, values);
  // 这里只是占位，你可以直接使用 supabase.from("patients").select("*") 等方式操作
  return [];
}
