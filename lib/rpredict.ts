export type PatientPayload = {
  age?: number;
  temp_c?: number;      // 或 temp_c_max
  wbc?: number;
  rr?: number;          // 或 rr_max
  fio2?: number;
  pao2?: number;
  pfratio?: number;     // 可选：你也可以直接给
  o2_device?: string;   // "nasal cannula" | "room air" | ...
  // 其他字段允许一起发，R 端会兜底
};

export async function predictV2(payload: PatientPayload | PatientPayload[]) {
  const res = await fetch("/api/rpredict-v2", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  let data: any; try { data = JSON.parse(text); } catch { data = { raw: text }; }
  if (!res.ok) throw new Error(data?.error || "v2 infer failed");
  return data; // 形如 [{ prob: 0.78 }]
}
