"use client";

import { useRef } from "react";

type QuickActionsProps = {
  onUploadImage?: (file: File) => void;
  onUploadCSV?: (file: File) => void;
};

export function QuickActions({ onUploadImage, onUploadCSV }: QuickActionsProps) {
  const imgInputRef = useRef<HTMLInputElement | null>(null);
  const csvInputRef = useRef<HTMLInputElement | null>(null);

  const handleImgChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f && onUploadImage) onUploadImage(f);
    if (imgInputRef.current) imgInputRef.current.value = ""; // 允许重复选择同一文件
  };

  const handleCsvChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f && onUploadCSV) onUploadCSV(f);
    if (csvInputRef.current) csvInputRef.current.value = "";
  };

  return (
    <div className="flex flex-wrap justify-center gap-3 px-2 pt-2">
      {/* 上传胸片按钮 */}
      <button
        type="button"
        onClick={() => imgInputRef.current?.click()}
        className="rounded-full border border-gray-400 px-4 py-1.5 text-sm font-medium transition hover:bg-zinc-800"
      >
        🖼️ Upload Chest X-ray
      </button>

      {/* 上传 CSV 按钮 */}
      <button
        type="button"
        onClick={() => csvInputRef.current?.click()}
        className="rounded-full border border-gray-400 px-4 py-1.5 text-sm font-medium transition hover:bg-zinc-800"
      >
        📄 Upload CSV for Prediction
      </button>

      {/* 隐藏输入框 */}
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
    </div>
  );
}
