"use client";

import { useEffect, useState } from "react";

type Asset = { key: string; url?: string; selected?: boolean };

export default function PatientDetailPage({ params }: { params: { id: string } }) {
  const patientId = params.id;
  const [assets, setAssets] = useState<Asset[]>([]);
  const [files, setFiles] = useState<FileList | null>(null);
  const [loading, setLoading] = useState(false);

  // 获取患者的影像文件
  async function refresh() {
    const res = await fetch(`/api/patients/${patientId}/assets`);
    const json = await res.json();
    setAssets(json);
  }

  useEffect(() => {
    refresh();
  }, [patientId]);

  // 上传图片
  async function handleUpload() {
    if (!files?.length) return;
    setLoading(true);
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
    setFiles(null);
    setLoading(false);
    refresh();
  }

  // 批量触发预测
  async function handlePredict() {
    const selected = assets.filter((a) => a.selected);
    if (!selected.length) return alert("Please select images.");
    setLoading(true);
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
    setLoading(false);
    alert("Prediction submitted!");
  }

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold">Patient Page</h1>
          <p className="text-sm text-gray-500">Patient ID: {patientId}</p>
        </div>
        <button
          onClick={refresh}
          className="px-3 py-2 rounded-lg border hover:bg-muted"
        >
          Refresh
        </button>
      </div>

      {/* 上传区域 */}
      <section className="border rounded-lg p-4">
        <h2 className="font-medium mb-2">Upload Patient Images</h2>
        <input type="file" multiple accept="image/*" onChange={(e) => setFiles(e.target.files)} />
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
          <h2 className="font-medium">Patient Images</h2>
          <button
            disabled={loading || !assets.some((a) => a.selected)}
            onClick={handlePredict}
            className="rounded bg-indigo-600 text-white px-3 py-2 disabled:opacity-50"
          >
            {loading ? "Processing..." : "Run Pneumonia Risk Score"}
          </button>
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
