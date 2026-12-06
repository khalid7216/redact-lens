import { NextResponse } from "next/server";

export async function GET() {
  const providers = [
    {
      id: "gemini" as const,
      configured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    },
    {
      id: "groq" as const,
      configured: Boolean(process.env.GROQ_API_KEY?.trim()),
    },
  ];

  return NextResponse.json({ providers });
}
