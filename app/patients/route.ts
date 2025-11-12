import { NextResponse } from "next/server";
import { sql } from "@/lib/db"; // 你的数据库封装

export async function POST(req: Request) {
  const { patient_code, name, dob } = await req.json();

  const existing = await sql`select * from patients where patient_code=${patient_code}`;
  if (existing.length) return NextResponse.json(existing[0]);

  const [row] = await sql`
    insert into patients (patient_code, name, dob)
    values (${patient_code}, ${name}, ${dob})
    returning *;
  `;

  return NextResponse.json(row);
}
