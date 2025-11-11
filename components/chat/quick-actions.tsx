"use client";

import { useRef } from "react";
import { toast } from "sonner";

export type QuickActionsProps = {
  onUploadImage?: (file: File) => void;    // Chest X-ray（图片）
  onUploadCSV?: (file: File) => void;      // Lab CSV (v1)
  onUploadPatient?: (file: File) => void;  // Patient JSON/CSV (v2)
  onAppendMessage?: (text: string) => void; // ✅ 默认流程也能把结果写回聊天
};

/** 简单 CSV -> JSON（逗号分隔，满足当前字段结构） */
function csvToJson(csvText: string): any[] {
  const lines = csvText.split(/\r?\n/).filter(Boolean);
  if (!lines.length) return [];
  const headers = lines[0].split(",").map(h => h.trim());
  const rows = lines.slice(1).map(line => {
    const cols = line.split(",");
    const obj: Record<string, any> = {};
    headers.forEach((h, i) => {
      const raw = (cols[i] ?? "").trim();
      if (/^(true|false)$/i.test(raw)) obj[h] = /^true$/i.test(raw);
      else if (raw === "" || /^null$/i.test(raw)) obj[h] = null;
      else if (!Number.isNaN(Number(raw))) obj[h] = Number(raw);
      else obj[h] = raw;
    });
    return obj;
  });
  return rows;
}

export function QuickActions({
  onUploadImage,
  onUploadCSV,
  onUploadPatient,
  onAppendMessage,
}: QuickActionsProps) {
  const imgInputRef = useRef<HTMLInputElement | null>(null);
  const csvInputRef = useRef<HTMLInputElement | null>(null);
  const patientInputRef = useRef<HTMLInputElement | null>(null);

  /** 🖼 Chest X-ray */
  const handleImgChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f && onUploadImage) onUploadImage(f);
    if (imgInputRef.current) imgInputRef.current.value = "";
  };

  /** 📄 Lab CSV → v1 */
  const handleCsvChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;

    if (onUploadCSV) {
      onUploadCSV(f);
      if (csvInputRef.current) csvInputRef.current.value = "";
      return;
    }

    // 默认：直发 /api/rpredict-v1，并把结果写回聊天
    try {
      const fd = new FormData();
      fd.append("file", f);
      const res = await fetch("/api/rpredict-v1", { method: "POST", body: fd });
      const txt = await res.text();
      let data: any; try { data = JSON.parse(txt); } catch { data = { raw: txt }; }
      if (!res.ok) throw new Error(data?.error || res.statusText);
      toast.success("Lab CSV (v1) 推理成功");
      const pretty = typeof data === "string" ? data : JSON.stringify(data, null, 2);
      onAppendMessage?.(`Lab (v1) result:\n${pretty}`);
      console.log("v1 result:", data);
    } catch (err: any) {
      toast.error(`CSV 推理失败: ${err.message || err}`);
    } finally {
      if (csvInputRef.current) csvInputRef.current.value = "";
    }
  };

  /** 👤 Patient JSON/CSV → v2（自动识别与转换） */
  const handlePatientChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;

    if (onUploadPatient) {
      onUploadPatient(f);
      if (patientInputRef.current) patientInputRef.current.value = "";
      return;
    }

    try {
      const ext = f.name.split(".").pop()?.toLowerCase();
      let payload: any;

      if (ext === "csv" || f.type.includes("csv")) {
        const text = await f.text();
        const rows = csvToJson(text);
        if (!rows.length) throw new Error("CSV is empty");
        payload = rows.length === 1 ? rows[0] : rows;
      } else {
        const text = await f.text();
        try {
          payload = JSON.parse(text);
        } catch {
          throw new Error("Invalid JSON file");
        }
      }

      const res = await fetch("/api/rpredict-v2", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const txt = await res.text();
      let data: any; try { data = JSON.parse(txt); } catch { data = { raw: txt }; }
      if (!res.ok) throw new Error(data?.error || res.statusText);

      toast.success("Patient (v2) 推理成功");
      const pretty = typeof data === "string" ? data : JSON.stringify(data, null, 2);
      onAppendMessage?.(`Patient (v2) result:\n${pretty}`); // ✅ 写回聊天
      console.log("v2 result:", data);
    } catch (err: any) {
      toast.error(`Patient Info 上传失败: ${err.message || err}`);
    } finally {
      if (patientInputRef.current) patientInputRef.current.value = "";
    }
  };

  return (
    <div className="flex flex-wrap justify-center gap-3 px-2 pt-2">
      {/* 🖼 Upload Chest X-ray */}
      <button
        type="button"
        onClick={() => imgInputRef.current?.click()}
        className="rounded-full border border-gray-400 px-4 py-1.5 text-sm font-medium transition hover:bg-zinc-800"
      >
        🖼️ Upload Chest X-ray
      </button>

      {/* 📄 Upload CSV for Prediction */}
      <button
        type="button"
        onClick={() => csvInputRef.current?.click()}
        className="rounded-full border border-gray-400 px-4 py-1.5 text-sm font-medium transition hover:bg-zinc-800"
      >
        📄 Upload CSV for Prediction
      </button>

      {/* 👤 Upload Patient Info for Prediction */}
      <button
        type="button"
        onClick={() => patientInputRef.current?.click()}
        className="rounded-full border border-gray-400 px-4 py-1.5 text-sm font-medium transition hover:bg-zinc-800"
      >
        👤 Upload Patient Info for Prediction
      </button>

      {/* 隐藏 inputs */}
      <input
        ref={imgInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handleImgChange}
      />
      <input
        ref={csvInputRef}
        type="file"
        accept=".csv,text/csv"
        className="hidden"
        onChange={handleCsvChange}
      />
      <input
        ref={patientInputRef}
        type="file"
        accept=".json,application/json,.csv,text/csv"
        className="hidden"
        onChange={handlePatientChange}
      />
    </div>
  );
}
