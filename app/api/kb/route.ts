import { NextRequest, NextResponse } from "next/server";
import { readKbFile, upsertKbEntry, type UpsertKbInput } from "@/lib/kb/store";

export async function GET() {
  try {
    const kb = await readKbFile();
    return NextResponse.json(kb);
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Could not read knowledge base file.",
      },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  let body: Partial<UpsertKbInput>;
  try {
    body = (await req.json()) as Partial<UpsertKbInput>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  if (!body.repoKey || typeof body.repoKey !== "string") {
    return NextResponse.json(
      { error: "repoKey is required." },
      { status: 400 }
    );
  }
  if (!body.reportKey || typeof body.reportKey !== "string") {
    return NextResponse.json(
      { error: "reportKey is required." },
      { status: 400 }
    );
  }
  if (!body.title || typeof body.title !== "string") {
    return NextResponse.json(
      { error: "title is required." },
      { status: 400 }
    );
  }
  if (!body.folder || typeof body.folder !== "string") {
    return NextResponse.json(
      { error: "folder is required." },
      { status: 400 }
    );
  }
  if (!body.explanation && !body.workflow) {
    return NextResponse.json(
      { error: "Either explanation or workflow must be provided." },
      { status: 400 }
    );
  }

  try {
    const res = await upsertKbEntry(body as UpsertKbInput);
    return NextResponse.json(res);
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Failed to save knowledge base entry.",
      },
      { status: 500 }
    );
  }
}
