import { NextRequest, NextResponse } from "next/server";
import { exportKbMarkdown, readKbFile } from "@/lib/kb/store";

export async function GET(req: NextRequest) {
  const format = req.nextUrl.searchParams.get("format") || "json";
  try {
    const kb = await readKbFile();
    if (format === "md") {
      const md = exportKbMarkdown(kb.entries);
      return new Response(md, {
        headers: {
          "Content-Type": "text/markdown; charset=utf-8",
          "Content-Disposition": 'attachment; filename="knowledge-base.md"',
        },
      });
    }

    return new Response(JSON.stringify(kb, null, 2), {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": 'attachment; filename="knowledge-base.json"',
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Export failed." },
      { status: 500 }
    );
  }
}
