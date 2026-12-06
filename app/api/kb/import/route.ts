import { NextRequest, NextResponse } from "next/server";
import { mergeKbImport, validateKbFile } from "@/lib/kb/store";

export async function POST(req: NextRequest) {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  try {
    const validated = validateKbFile(raw);
    const result = await mergeKbImport(validated);
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Invalid KB file format." },
      { status: 400 }
    );
  }
}
