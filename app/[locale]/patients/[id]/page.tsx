"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter, useParams } from "next/navigation";

type Asset = { key: string; url?: string; selected?: boolean };

export default function PatientDetailPage({
  params,
}: {
  params: { id: string; locale?: string };
}) {
  const router = useRouter();
  const { locale } = useParams() as { locale?: string };
  const prefix = locale ? `/${locale}` : "";

  const patientId = params.id;
  const [assets, setAssets] = useState<Asset[]>([]);
  const [files, setFiles] = useState<FileList | null>(null);
  const [loading, setLoading] = useState(false);

  const selectedCount = useMemo(
    () => assets.filter((a) => a.selected).length,
    [assets]
  );

  async function refresh() {
    const res = await fetch(`/api/patients/${patientId}/assets`);
    if (!res.ok) {
      alert("Failed to load patient assets.");
      return;
    }
    const json = await res.json();
    setAssets(json);
  }

  useEffect(() => {
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [patientId]);

  async function handleUpload() {
    if (!files?.length) return;
    setLoading(true);
    try {
      for (const file of Array.from(files)) {
        const pres = await fetch(`/api/patients/${patientId}/upload/presign`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            model_name: "pneumonia_xray",
            filename: file.name,
            contentType: file.type,
          }),
        }).then((r) => r.json());

        await fetch(pres.url, {
          method: "PUT",
          body: file,
          headers: { "Content-Type": file.type },
        });
      }
    } finally {
      setFiles(null);
      setLoading(false);
      refresh();
    }
  }

  async function handlePredict() {
    const selected = assets.filter((a) => a.selected);
    if (!selected.length) {
      alert("Please select images.");
      return;
    }
    setLoading(true);
    try {
      await Promise.all(
        selected.map((a) =>
          fetch(`/api/predictions/run`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              patient_id: patientId,
              model_name: "pneumonia_xray",
              file_key: a.key,
            }),
          })
        )
      );
      alert("Prediction submitted!");
    } finally {
      setLoading(false);
    }
  }

  // 关闭：优先返回上一页；无历史记录则尝试关闭标签页
  function handleClose() {
    if (typeof window !== "undefined") {
      if (window.history.length > 1) window.history.back();
      else window.close();
    }
  }

  // 新增：回到管理页（带当前 locale）
  function handleGoManage() {
    router.push(`${prefix}/patients`);
  }

  // 新增：全选 / 清空
  function selectAll(v: boolean) {
    setAssets((prev) => prev.map((a) => ({ ...a, selected: v })));
  }

  return (
    <div className="p-6 space-y-6">
      {/* 顶部：标题 + 操作区 */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold">Patient Page</h1>
          <p className="text-sm text-gray-500">Patient ID: {patientId}</p>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={handleGoManage}
            className="px-3 py-2 rounded-lg border hover:bg-muted"
            title="Back to Manage"
          >
            Manage
          </button>
          <button
            onClick={refresh}
            className="px-3 py-2 rounded-lg border hover:bg-muted"
          >
            Refresh
          </button>
          <button
            onClick={handleClose}
            title="Close"
            className="w-8 h-8 flex items-center justify-center rounded-lg border border-gray-600 text-gray-300 hover:text-white hover:bg-red-600 transition"
          >
            ×
          </button>
        </div>
      </div>

      {/* 上传 */}
      <section className="border rounded-lg p-4">
        <h2 className="font-medium mb-2">Upload Patient Images</h2>
        <input
          type="file"
          multiple
          accept="image/*"
          onChange={(e) => setFiles(e.target.files)}
        />
        <div className="mt-3">
          <button
            disabled={!files?.length || loading}
            onClick={handleUpload}
            className="rounded bg-black text-white px-3 py-2 disabled:opacity-50"
          >
            {loading ? "Uploading..." : "Upload Images"}
          </button>
        </div>
      </section>

      {/* 图库 + 批量预测 */}
      <section>
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-2">
            <h2 className="font-medium">Patient Images</h2>
            <span className="text-xs text-gray-500">
              {selectedCount > 0 ? `${selectedCount} selected` : ""}
            </span>
          </div>

        <div className="flex items-center gap-2">
            <button
              onClick={() => selectAll(true)}
              disabled={assets.length === 0}
              className="rounded border px-3 py-1.5 disabled:opacity-50"
              title="Select all"
            >
              Select All
            </button>
            <button
              onClick={() => selectAll(false)}
              disabled={assets.length === 0}
              className="rounded border px-3 py-1.5 disabled:opacity-50"
              title="Clear"
            >
              Clear
            </button>
            <button
              disabled={loading || !assets.some((a) => a.selected)}
              onClick={handlePredict}
              className="rounded bg-indigo-600 text-white px-3 py-2 disabled:opacity-50"
            >
              {loading ? "Processing..." : "Run Pneumonia Risk Score"}
            </button>
          </div>
        </div>

        {assets.length === 0 ? (
          <p className="text-sm text-gray-500">No images yet. Upload to start.</p>
        ) : (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {assets.map((a, i) => (
              <div
                key={a.key}
                className={`relative border rounded-lg overflow-hidden cursor-pointer ${
                  a.selected ? "ring-2 ring-red-500" : ""
                }`}
                onClick={() => {
                  const next = [...assets];
                  next[i] = { ...next[i], selected: !next[i].selected };
                  setAssets(next);
                }}
              >
                <img
                  src={a.url}
                  alt={a.key}
                  className="object-cover w-full h-36"
                />
                <p className="absolute bottom-0 left-0 right-0 bg-black/40 text-[10px] text-white px-1 py-0.5 truncate">
                  {a.key.split("/").pop()}
                </p>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
