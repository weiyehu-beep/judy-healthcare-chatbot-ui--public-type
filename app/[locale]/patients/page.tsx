"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter, useParams } from "next/navigation";

type Patient = {
  id: string;
  patient_code: string;
  name: string | null;
  dob: string | null;
  created_at: string;
};

export default function PatientsManagePage() {
  const router = useRouter();
  const { locale } = useParams() as { locale?: string };
  const prefix = locale ? `/${locale}` : "";

  const [patients, setPatients] = useState<Patient[]>([]);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const limit = 20;

  const q = useMemo(() => query.trim(), [query]);

  async function fetchPatients() {
    setLoading(true);
    try {
      const res = await fetch(
        `/api/patients/list?limit=${limit}&page=${page}&q=${encodeURIComponent(q)}`
      );
      const data = await res.json();
      setPatients(data.items || []);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    fetchPatients();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, q]);

  // ✅ 新增：返回主页
  function goHome() {
    router.push(`${prefix}/`);
  }

  return (
    <div className="p-6 space-y-6">
      {/* 顶部工具栏 */}
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Manage Patients</h1>

        <div className="flex gap-2">
          {/* Back to Home */}
          <button
            onClick={goHome}
            className="rounded border px-3 py-2 hover:bg-muted transition"
          >
            ← Back to Home
          </button>

          {/* Create Patient */}
          <button
            onClick={() => router.push(`${prefix}/patients/new`)}
            className="rounded bg-black text-white px-4 py-2 hover:bg-gray-800"
          >
            + Create Patient
          </button>
        </div>
      </div>

      {/* 搜索栏 */}
      <div className="flex gap-2">
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search by patient code or name..."
          className="w-full rounded border px-3 py-2 bg-background"
        />
        <button
          onClick={() => {
            setPage(1);
            fetchPatients();
          }}
          className="rounded border px-3 py-2 hover:bg-muted"
        >
          Search
        </button>
      </div>

      {/* 列表表格 */}
      <div className="rounded-lg border overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-muted/40">
            <tr>
              <th className="text-left px-3 py-2">Patient Code</th>
              <th className="text-left px-3 py-2">Name</th>
              <th className="text-left px-3 py-2">DOB</th>
              <th className="text-left px-3 py-2">Created At</th>
              <th className="text-right px-3 py-2">Action</th>
            </tr>
          </thead>
          <tbody>
            {patients.length === 0 ? (
              <tr>
                <td colSpan={5} className="text-center px-3 py-6 text-gray-500">
                  {loading ? "Loading..." : "No patients found."}
                </td>
              </tr>
            ) : (
              patients.map((p) => (
                <tr key={p.id} className="border-t">
                  <td className="px-3 py-2">{p.patient_code}</td>
                  <td className="px-3 py-2">{p.name ?? "-"}</td>
                  <td className="px-3 py-2">{p.dob ?? "-"}</td>
                  <td className="px-3 py-2">
                    {new Date(p.created_at).toLocaleString()}
                  </td>
                  <td className="text-right px-3 py-2">
                    <button
                      onClick={() =>
                        router.push(`${prefix}/patients/${p.id}`)
                      }
                      className="rounded bg-indigo-600 text-white px-3 py-1.5 hover:bg-indigo-700"
                    >
                      Open
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* 分页 */}
      <div className="flex justify-end items-center gap-2">
        <button
          disabled={page <= 1}
          onClick={() => setPage((p) => Math.max(1, p - 1))}
          className="rounded border px-3 py-1.5 disabled:opacity-50"
        >
          Prev
        </button>
        <span className="text-sm text-gray-500">Page {page}</span>
        <button
          onClick={() => setPage((p) => p + 1)}
          className="rounded border px-3 py-1.5"
        >
          Next
        </button>
      </div>
    </div>
  );
}
