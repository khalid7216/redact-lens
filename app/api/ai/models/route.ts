import { NextRequest, NextResponse } from "next/server";

type ProviderId = "gemini" | "groq";

interface CachedModels {
  models: string[];
  defaultModel: string;
  expiresAt: number;
}

const CACHE_TTL_MS = 10 * 60 * 1000;
const modelCache = new Map<ProviderId, CachedModels>();

function pickDefaultGemini(models: string[]): string {
  const envModel = process.env.GEMINI_MODEL?.trim();
  if (envModel) return envModel;
  return models.find((m) => m.toLowerCase().includes("flash")) ?? models[0] ?? "";
}

function pickDefaultGroq(models: string[]): string {
  const envModel = process.env.GROQ_MODEL?.trim();
  if (envModel) return envModel;
  return (
    models.find((m) => /70b|versatile/i.test(m)) ?? models[0] ?? ""
  );
}

export async function GET(req: NextRequest) {
  const provider = req.nextUrl.searchParams.get("provider");
  if (provider !== "gemini" && provider !== "groq") {
    return NextResponse.json(
      { error: "Invalid provider. Expected 'gemini' or 'groq'." },
      { status: 400 }
    );
  }

  const now = Date.now();
  const cached = modelCache.get(provider);
  if (cached && cached.expiresAt > now) {
    return NextResponse.json({
      models: cached.models,
      defaultModel: cached.defaultModel,
    });
  }

  if (provider === "gemini") {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      return NextResponse.json(
        { error: "GEMINI_API_KEY is not configured." },
        { status: 400 }
      );
    }

    const res = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models",
      {
        headers: {
          "x-goog-api-key": apiKey,
        },
      }
    );

    if (!res.ok) {
      const envModel = process.env.GEMINI_MODEL?.trim();
      if (envModel) {
        return NextResponse.json({ models: [envModel], defaultModel: envModel });
      }
      return NextResponse.json(
        { error: `Gemini models request failed (HTTP ${res.status}).` },
        { status: res.status }
      );
    }

    const data = (await res.json()) as {
      models?: Array<{
        name?: string;
        supportedGenerationMethods?: string[];
      }>;
    };

    const models = (data.models || [])
      .filter((m) =>
        m.supportedGenerationMethods?.includes("generateContent")
      )
      .map((m) => (m.name || "").replace(/^models\//, ""))
      .filter(Boolean);

    const defaultModel = pickDefaultGemini(models);
    modelCache.set("gemini", {
      models,
      defaultModel,
      expiresAt: now + CACHE_TTL_MS,
    });

    return NextResponse.json({ models, defaultModel });
  }

  // Groq
  const apiKey = process.env.GROQ_API_KEY?.trim();
  if (!apiKey) {
    return NextResponse.json(
      { error: "GROQ_API_KEY is not configured." },
      { status: 400 }
    );
  }

  const res = await fetch("https://api.groq.com/openai/v1/models", {
    headers: {
      Authorization: `Bearer ${apiKey}`,
    },
  });

  if (!res.ok) {
    const envModel = process.env.GROQ_MODEL?.trim();
    if (envModel) {
      return NextResponse.json({ models: [envModel], defaultModel: envModel });
    }
    return NextResponse.json(
      { error: `Groq models request failed (HTTP ${res.status}).` },
      { status: res.status }
    );
  }

  const data = (await res.json()) as {
    data?: Array<{ id?: string }>;
  };

  const models = (data.data || [])
    .map((m) => m.id || "")
    .filter(Boolean)
    .filter((id) => !/(whisper|tts|guard|embed)/i.test(id));

  const defaultModel = pickDefaultGroq(models);
  modelCache.set("groq", {
    models,
    defaultModel,
    expiresAt: now + CACHE_TTL_MS,
  });

  return NextResponse.json({ models, defaultModel });
}
