"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export default function NewPatientPage() {
  const router = useRouter();
  const [form, setForm] = useState({ patient_code: "", name: "", dob: "" });
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    const res = await fetch("/api/patients", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(form),
    });
    const patient = await res.json();
    setLoading(false);
    router.push(`/patients/${patient.id}`);
  }

  return (
    <div className="p-6 max-w-xl mx-auto">
      <h1 className="text-2xl font-semibold mb-6">Create New Patient</h1>
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="block text-sm font-medium mb-1">
            Patient Code *
          </label>
          <input
            type="text"
            required
            value={form.patient_code}
            onChange={(e) =>
              setForm({ ...form, patient_code: e.target.value })
            }
            className="w-full rounded-lg border px-3 py-2 bg-background"
            placeholder="e.g. P-001"
          />
        </div>

        <div>
          <label className="block text-sm font-medium mb-1">Name</label>
          <input
            type="text"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            className="w-full rounded-lg border px-3 py-2 bg-background"
            placeholder="Patient name"
          />
        </div>

        <div>
          <label className="block text-sm font-medium mb-1">Date of Birth</label>
          <input
            type="date"
            value={form.dob}
            onChange={(e) => setForm({ ...form, dob: e.target.value })}
            className="w-full rounded-lg border px-3 py-2 bg-background"
          />
        </div>

        <button
          type="submit"
          disabled={loading || !form.patient_code}
          className="rounded-lg bg-black text-white px-4 py-2 hover:bg-gray-800 disabled:opacity-50"
        >
          {loading ? "Creating..." : "Create Patient Page"}
        </button>
      </form>
    </div>
  );
}
