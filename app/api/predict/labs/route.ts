import { NextRequest, NextResponse } from "next/server";
import { uploadCsvToS3 } from "@/lib/server/s3-upload";

export const runtime = "nodejs";

// —— 版本标记（看到这行就说明这份文件在跑）——
const ROUTE_VERSION = "labs-route-v4";

const REQUIRED_HEADERS = [
  "BAL_cfu_ml",
  "PSB_cfu_ml",
  "ETA_cfu_ml",              // ← 用它现在的版本
  "Lung_tisssue_cfu_g",      // ← 用三个 s
  "BAL_semiq_meets_thresh",
  "PSB_semiq_meets_thresh",
  "ETA_semiq_meets_thresh",
  "BAL_intracellular_bacteria_pct",
  "histopath_abscess_or_pmn",
  "histopath_fungal_invasion",
  "organism_identified_blood",
  "organism_identified_pleural",
  "resp_pathogen_detected_non_culture",
  "paired_serology_fourfold_rise",
  "legionella_urinary_antigen_pos",
];



// 别名映射：把常见写法映射到后端要的“标准名”（含错拼）
const HEADER_ALIAS: Record<string, string> = {
  "bal_cfu_ml": "BAL_cfu_ml",
  "psb_cfu_ml": "PSB_cfu_ml",

  // ETA 的各种写法 → 统一成 ETA_cfu_ml
  "eta_cfu_ml": "ETA_cfu_ml",
  "ETTA_cfu_ml": "ETA_cfu_ml",

  // Lung 的各种写法 → 统一成 Lung_tisssue_cfu_g（3 个 s）
  "lung_tissue_cfu_g": "Lung_tisssue_cfu_g",
  "Lung_tissue_cfu_g": "Lung_tisssue_cfu_g",
  "Lunng_tissue_cfu_g": "Lung_tisssue_cfu_g",
  "Lung__tissue_cfu_g": "Lung_tisssue_cfu_g",

  "bal_semiq_meets_thresh": "BAL_semiq_meets_thresh",
  "psb_semiq_meets_thresh": "PSB_semiq_meets_thresh",
  "eta_semiq_meets_thresh": "ETA_semiq_meets_thresh",
  "bal_intracellular_bacteria_pct": "BAL_intracellular_bacteria_pct",
  "histopath_abscess_or_pmn": "histopath_abscess_or_pmn",
  "histopath_fungal_invasion": "histopath_fungal_invasion",
  "organism_identified_blood": "organism_identified_blood",
  "organism_identified_pleural": "organism_identified_pleural",
  "resp_pathogen_detected_non_culture": "resp_pathogen_detected_non_culture",
  "paired_serology_fourfold_rise": "paired_serology_fourfold_rise",
  "legionella_urinary_antigen_pos": "legionella_urinary_antigen_pos",
};



function normalizeHeaderCell(h: string) {
  const trimmed = h.replace(/^\uFEFF/, "").trim(); // 去 BOM + 收尾空白
  const key = trimmed.replace(/\s+/g, "_");
  return HEADER_ALIAS[key] || trimmed;
}

// 把任意 CSV 文本 → 规范表头 + 统一分隔符（outDelim）
function normalizeCsv(text: string, outDelim: string) {
  const rawLines = text.replace(/\r/g, "").split("\n");

  // 1) 去掉开头的脏行：XML 声明、HTML/XML 标签、空行
  const cleaned: string[] = [];
  for (const ln of rawLines) {
    const s = ln.trim();
    if (!s) continue;                   // 空行
    if (/^<\?xml\b/i.test(s)) continue; // <?xml ...?>
    if (/^<\w+/.test(s)) continue;      // <Workbook>、<html> 等
    cleaned.push(ln);
  }
  if (!cleaned.length) return text;

  // 2) 选出最像表头的一行（命中已知列名越多越像）
  const delimRegex = /,|;|\t/;
  const knownSet = new Set([
    "BAL_cfu_ml","PSB_cfu_ml","ETA_cfu_ml","ETTA_cfu_ml",
    "Lung_tissue_cfu_g","Lunng_tissue_cfu_g",
    "BAL_semiq_meets_thresh","PSB_semiq_meets_thresh","ETA_semiq_meets_thresh",
    "BAL_intracellular_bacteria_pct","histopath_abscess_or_pmn","histopath_fungal_invasion",
    "organism_identified_blood","organism_identified_pleural",
    "resp_pathogen_detected_non_culture","paired_serology_fourfold_rise","legionella_urinary_antigen_pos",
  ]);
  const norm = (h: string) => h.replace(/^\uFEFF/, "").trim().replace(/\s+/g, "_");

  const scored = cleaned.map((ln, idx) => {
    const cells = ln.split(delimRegex).map(norm);
    let score = 0; for (const c of cells) if (knownSet.has(c)) score++;
    return { idx, cells, score };
  }).sort((a,b)=>b.score-a.score);

  const headerIdx = scored[0].score >= 3 ? scored[0].idx : 0;
  const lines = cleaned.slice(headerIdx);

  // 3) 规范化表头到后端当前要的拼写，并补全缺列
  const rawHeader = lines[0].split(delimRegex);
  const header = rawHeader.map((h) => normalizeHeaderCell(h));
  const set = new Set(header);
  for (const want of REQUIRED_HEADERS) if (!set.has(want)) header.push(want);

  console.log("🧪 [labs-route-v4] header ->", header.join("|"));

  // 4) 写回表头 + 统一正文分隔符
  lines[0] = header.join(outDelim);
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trim()) lines[i] = lines[i].split(delimRegex).join(outDelim);
  }

  return lines.join("\n");
}


// 真正把“修好的 CSV”送到后端（自适应 /predict 或 /predict_csv）
async function sendNormalizedCsv(upstream: string, csvText: string, filename: string) {
  const isJsonEndpoint = /\/predict(\?|$)/.test(upstream);
  const isFileEndpoint = /\/predict_csv(\?|$)/.test(upstream);

  if (isFileEndpoint) {
    const out = new FormData();
    out.append("file", new Blob([csvText], { type: "text/csv" }), filename);
    return await fetch(upstream, { method: "POST", body: out });
  }

  if (isJsonEndpoint) {
    // 上传到 S3 再发 JSON
    const fixedFile = new File([csvText], filename, { type: "text/csv" });
    const up = await uploadCsvToS3({ file: fixedFile, filename, kind: "labs" });
    const payload = {
      s3_url: up.s3_url,
      presigned_url: up.presigned_url,
      bucket: up.bucket,
      region: up.region,
      key: up.key,
    };
    console.log(`➡️  [${ROUTE_VERSION}] payload:`, payload);
    return await fetch(upstream, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  }

  throw new Error(`LAB_API_URL must end with /predict or /predict_csv, got: ${upstream}`);
}

export async function POST(req: NextRequest) {
  const upstream = process.env.LAB_API_URL!;
  console.log(`🚀 [${ROUTE_VERSION}] upstream =`, upstream);
  if (!upstream) return NextResponse.json({ error: "LAB_API_URL not set" }, { status: 400 });

  const form = await req.formData();
  const file = (form.get("file") as Blob) || (form.get("csv") as Blob) || (form.get("files") as Blob);
  if (!file || !(file instanceof Blob)) {
    return NextResponse.json({ error: "missing 'file' in form-data", keys: Array.from(form.keys()) }, { status: 400 });
  }

  const raw = Buffer.from(await file.arrayBuffer()).toString("utf-8");

  // 依次尝试 3 种分隔符：逗号 → 分号 → 制表符
  const tries = [",", ";", "\t"];
  let lastText = "", lastStatus = 0, lastBody = "";

  for (const delim of tries) {
    const fixed = normalizeCsv(raw, delim);
    const res = await sendNormalizedCsv(upstream, fixed, (file as any)?.name || "input.csv");
    const body = await res.text();

    console.log(`⬅️  [${ROUTE_VERSION}] upstream status(${delim}) =`, res.status, "body:", body.slice(0, 300));

    // 如果不是 “Missing fields” 就直接返回
    if (!/Missing fields/i.test(body)) {
      try { return NextResponse.json(JSON.parse(body), { status: res.status }); }
      catch { return NextResponse.json({ raw: body }, { status: res.status }); }
    }

    // 记录最后一次错误，继续尝试下一种分隔符
    lastText = body;
    lastStatus = res.status;
    lastBody = body;
  }

  // 三种都失败，返回最后一次的内容，同时把我们发送的“最终表头”也返回，便于你在前端看到
  return NextResponse.json({
    error: "Backend still reports missing fields after 3 delimiters.",
    backend: lastBody,
    hint: "Check console logs for 'header ->' to see what was sent.",
  }, { status: lastStatus || 200 });
}
