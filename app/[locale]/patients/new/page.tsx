"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export default function NewPatientPage() {
  const router = useRouter();
  const [form, setForm] = useState({ patient_code: "", name: "", dob: "" });
  const [loading, setLoading] = useState(false);

  function handleClose() {
    if (window.history.length > 1) router.back();
    else window.close();
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    const res = await fetch("/api/patients", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(form),
    });
    const patient = await res.json();
    setLoading(false);
    router.push(`/patients/${patient.id}`); // 如果你使用 locale 前缀，则改成 `${prefix}/patients/${patient.id}`
  }

  return (
    <div className="p-6 max-w-xl mx-auto space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Create New Patient</h1>
        <button
          onClick={handleClose}
          title="Close"
          className="w-8 h-8 flex items-center justify-center rounded-lg border border-gray-600 text-gray-300 hover:text-white hover:bg-red-600 transition"
        >
          ×
        </button>
      </div>

      <form onSubmit={onSubmit} className="space-y-3">
        <input className="w-full rounded border px-3 py-2" required placeholder="Patient Code"
               value={form.patient_code} onChange={(e)=>setForm({...form, patient_code:e.target.value})}/>
        <input className="w-full rounded border px-3 py-2" placeholder="Name"
               value={form.name} onChange={(e)=>setForm({...form, name:e.target.value})}/>
        <input type="date" className="w-full rounded border px-3 py-2"
               value={form.dob} onChange={(e)=>setForm({...form, dob:e.target.value})}/>
        <button disabled={loading || !form.patient_code}
                className="rounded bg-black text-white px-4 py-2 disabled:opacity-50">
          {loading ? "Creating..." : "Create Patient Page"}
        </button>
      </form>
    </div>
  );
}
