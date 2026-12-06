import fs from "fs/promises";
import path from "path";
import type {
  ApprovedExplanation,
  ApprovedWorkflow,
  KbEntry,
  KbFile,
} from "./types";
import { normalizeSourceUrl } from "./folders";
import { redactSecretStrings } from "./redact";

export function getDefaultKbPath(): string {
  return path.join(process.cwd(), "data", "knowledge-base.json");
}

function getBackupPath(filePath: string): string {
  const dir = path.dirname(filePath);
  const base = path.basename(filePath, ".json");
  return path.join(dir, `${base}.bak.json`);
}

let writeQueue: Promise<unknown> = Promise.resolve();

function serializeWrite<T>(fn: () => Promise<T>): Promise<T> {
  const next = writeQueue.then(fn, fn);
  writeQueue = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

export function validateKbFile(raw: unknown): KbFile {
  if (!raw || typeof raw !== "object") {
    throw new Error("KB file must be a JSON object.");
  }
  const obj = raw as Record<string, unknown>;
  if (obj.version !== 1) {
    throw new Error("KB file version must be 1.");
  }
  if (!Array.isArray(obj.entries)) {
    throw new Error("KB file entries must be an array.");
  }
  for (let i = 0; i < obj.entries.length; i++) {
    const e = obj.entries[i] as Partial<KbEntry> | null;
    if (!e || typeof e !== "object" || typeof e.id !== "string" || !e.id) {
      throw new Error(`Invalid KB entry at index ${i}: missing id.`);
    }
    if (typeof e.title !== "string" || typeof e.folder !== "string") {
      throw new Error(`Invalid KB entry "${e.id}": missing title or folder.`);
    }
  }
  return { version: 1, entries: obj.entries as KbEntry[] };
}

export async function readKbFile(
  filePath = getDefaultKbPath()
): Promise<KbFile> {
  try {
    const raw = await fs.readFile(filePath, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    return validateKbFile(parsed);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return { version: 1, entries: [] };
    }
    throw err;
  }
}

export async function writeKbFileAtomic(
  data: KbFile,
  filePath = getDefaultKbPath()
): Promise<void> {
  validateKbFile(data);
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true });

  const serialized = JSON.stringify(data, null, 2);
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}.${Math.random()
    .toString(36)
    .slice(2, 8)}`;

  await fs.writeFile(tmpPath, serialized, "utf8");

  // Keep previous version in .bak.json if main file exists
  try {
    await fs.access(filePath);
    await fs.copyFile(filePath, getBackupPath(filePath));
  } catch {
    // No previous file to back up
  }

  await fs.rename(tmpPath, filePath);
}

export interface UpsertKbInput {
  repoKey: string;
  reportKey: string;
  title: string;
  sourceUrl?: string;
  program?: string;
  folder: string;
  tags?: string[];
  notes?: string;
  explanation?: Omit<ApprovedExplanation, "approvedAt" | "updatedAt">;
  workflow?: Omit<ApprovedWorkflow, "approvedAt" | "updatedAt">;
}

function redactEntryFields(entry: KbEntry): KbEntry {
  const r = redactSecretStrings;
  return {
    ...entry,
    title: r(entry.title),
    notes: entry.notes !== undefined ? r(entry.notes) : undefined,
    explanation: entry.explanation
      ? {
          ...entry.explanation,
          en: {
            overview: r(entry.explanation.en.overview),
            technicalBreakdown: r(entry.explanation.en.technicalBreakdown),
            howItWorks: r(entry.explanation.en.howItWorks),
            rootCause: r(entry.explanation.en.rootCause),
            requestResponseAnalysis: r(
              entry.explanation.en.requestResponseAnalysis
            ),
            impact: r(entry.explanation.en.impact),
            observations: r(entry.explanation.en.observations),
          },
          ur: {
            overview: r(entry.explanation.ur.overview),
            technicalBreakdown: r(entry.explanation.ur.technicalBreakdown),
            howItWorks: r(entry.explanation.ur.howItWorks),
            rootCause: r(entry.explanation.ur.rootCause),
            requestResponseAnalysis: r(
              entry.explanation.ur.requestResponseAnalysis
            ),
            impact: r(entry.explanation.ur.impact),
            observations: r(entry.explanation.ur.observations),
          },
        }
      : undefined,
    workflow: entry.workflow
      ? {
          ...entry.workflow,
          en: {
            logic: r(entry.workflow.en.logic),
            steps: entry.workflow.en.steps.map(r),
            checks: (entry.workflow.en.checks || []).map(r),
          },
          ur: {
            logic: r(entry.workflow.ur.logic),
            steps: entry.workflow.ur.steps.map(r),
            checks: (entry.workflow.ur.checks || []).map(r),
          },
        }
      : undefined,
  };
}

export function findExistingEntryIndex(
  entries: KbEntry[],
  id: string,
  sourceUrl?: string
): number {
  const byId = entries.findIndex((e) => e.id === id);
  if (byId !== -1) return byId;

  const normUrl = normalizeSourceUrl(sourceUrl);
  if (normUrl) {
    return entries.findIndex(
      (e) => normalizeSourceUrl(e.sourceUrl) === normUrl
    );
  }
  return -1;
}

export async function upsertKbEntry(
  input: UpsertKbInput,
  filePath = getDefaultKbPath()
): Promise<{ entry: KbEntry; created: boolean }> {
  return serializeWrite(async () => {
    const kb = await readKbFile(filePath);
    const now = new Date().toISOString();
    const id = `${input.repoKey}::${input.reportKey}`;
    const existingIdx = findExistingEntryIndex(kb.entries, id, input.sourceUrl);

    if (existingIdx !== -1) {
      const prev = kb.entries[existingIdx];
      const updated: KbEntry = {
        ...prev,
        title: input.title || prev.title,
        sourceUrl: input.sourceUrl ?? prev.sourceUrl,
        program: input.program ?? prev.program,
        folder: input.folder || prev.folder,
        tags: input.tags ?? prev.tags,
        notes: input.notes !== undefined ? input.notes : prev.notes,
        explanation: input.explanation
          ? {
              approvedAt: prev.explanation?.approvedAt || now,
              updatedAt: now,
              en: input.explanation.en,
              ur: input.explanation.ur,
            }
          : prev.explanation,
        workflow: input.workflow
          ? {
              approvedAt: prev.workflow?.approvedAt || now,
              updatedAt: now,
              en: input.workflow.en,
              ur: input.workflow.ur,
            }
          : prev.workflow,
        updatedAt: now,
      };
      const clean = redactEntryFields(updated);
      kb.entries[existingIdx] = clean;
      await writeKbFileAtomic(kb, filePath);
      return { entry: clean, created: false };
    }

    const createdEntry: KbEntry = redactEntryFields({
      id,
      repoKey: input.repoKey,
      reportKey: input.reportKey,
      title: input.title,
      sourceUrl: input.sourceUrl,
      program: input.program,
      folder: input.folder,
      tags: input.tags || [],
      notes: input.notes,
      explanation: input.explanation
        ? {
            approvedAt: now,
            updatedAt: now,
            en: input.explanation.en,
            ur: input.explanation.ur,
          }
        : undefined,
      workflow: input.workflow
        ? {
            approvedAt: now,
            updatedAt: now,
            en: input.workflow.en,
            ur: input.workflow.ur,
          }
        : undefined,
      createdAt: now,
      updatedAt: now,
    });

    kb.entries.push(createdEntry);
    await writeKbFileAtomic(kb, filePath);
    return { entry: createdEntry, created: true };
  });
}

export async function patchKbEntry(
  id: string,
  patch: {
    title?: string;
    folder?: string;
    tags?: string[];
    notes?: string;
    explanation?: { en: ApprovedExplanation["en"]; ur: ApprovedExplanation["ur"] };
    workflow?: { en: ApprovedWorkflow["en"]; ur: ApprovedWorkflow["ur"] };
    deleteWorkflowOnly?: boolean;
  },
  filePath = getDefaultKbPath()
): Promise<KbEntry | null> {
  return serializeWrite(async () => {
    const kb = await readKbFile(filePath);
    const idx = kb.entries.findIndex((e) => e.id === id);
    if (idx === -1) return null;

    const prev = kb.entries[idx];
    const now = new Date().toISOString();

    const next: KbEntry = {
      ...prev,
      title: patch.title ?? prev.title,
      folder: patch.folder ?? prev.folder,
      tags: patch.tags ?? prev.tags,
      notes: patch.notes !== undefined ? patch.notes : prev.notes,
      explanation: patch.explanation
        ? {
            approvedAt: prev.explanation?.approvedAt || now,
            updatedAt: now,
            en: patch.explanation.en,
            ur: patch.explanation.ur,
          }
        : prev.explanation,
      workflow: patch.deleteWorkflowOnly
        ? undefined
        : patch.workflow
        ? {
            approvedAt: prev.workflow?.approvedAt || now,
            updatedAt: now,
            en: patch.workflow.en,
            ur: patch.workflow.ur,
          }
        : prev.workflow,
      updatedAt: now,
    };

    const clean = redactEntryFields(next);
    kb.entries[idx] = clean;
    await writeKbFileAtomic(kb, filePath);
    return clean;
  });
}

export async function deleteKbEntry(
  id: string,
  filePath = getDefaultKbPath()
): Promise<boolean> {
  return serializeWrite(async () => {
    const kb = await readKbFile(filePath);
    const nextEntries = kb.entries.filter((e) => e.id !== id);
    if (nextEntries.length === kb.entries.length) return false;
    await writeKbFileAtomic({ version: 1, entries: nextEntries }, filePath);
    return true;
  });
}

export async function mergeKbImport(
  imported: KbFile,
  filePath = getDefaultKbPath()
): Promise<{
  added: number;
  updated: number;
  skipped: number;
  entries: KbEntry[];
}> {
  validateKbFile(imported);
  return serializeWrite(async () => {
    const kb = await readKbFile(filePath);
    let added = 0;
    let updated = 0;
    let skipped = 0;

    for (const rawEntry of imported.entries) {
      const entry = redactEntryFields(rawEntry);
      const idx = kb.entries.findIndex((e) => e.id === entry.id);
      if (idx === -1) {
        kb.entries.push(entry);
        added += 1;
      } else if (entry.updatedAt > kb.entries[idx].updatedAt) {
        kb.entries[idx] = entry;
        updated += 1;
      } else {
        skipped += 1;
      }
    }

    await writeKbFileAtomic(kb, filePath);
    return { added, updated, skipped, entries: kb.entries };
  });
}

export function exportKbMarkdown(entries: KbEntry[]): string {
  const byFolder = new Map<string, KbEntry[]>();
  for (const e of entries) {
    const list = byFolder.get(e.folder) || [];
    list.push(e);
    byFolder.set(e.folder, list);
  }

  const lines: string[] = [];
  for (const [folder, items] of byFolder.entries()) {
    lines.push(`# ${folder}`, "");
    for (const item of items) {
      lines.push(`## ${item.title}`);
      if (item.program) lines.push(`Program: ${item.program}`);
      if (item.sourceUrl) lines.push(`Source: ${item.sourceUrl}`);
      lines.push("");

      if (item.explanation) {
        lines.push("### Explanation (English)");
        lines.push(`**Overview:** ${item.explanation.en.overview}`);
        lines.push(`**Technical breakdown:** ${item.explanation.en.technicalBreakdown}`);
        lines.push(`**How it works:** ${item.explanation.en.howItWorks}`);
        lines.push(`**Root cause:** ${item.explanation.en.rootCause}`);
        lines.push(`**Request/Response:** ${item.explanation.en.requestResponseAnalysis}`);
        lines.push(`**Impact:** ${item.explanation.en.impact}`);
        lines.push(`**Observations:** ${item.explanation.en.observations}`, "");

        lines.push("### Explanation (Roman Urdu)");
        lines.push(`**Overview:** ${item.explanation.ur.overview}`);
        lines.push(`**Technical breakdown:** ${item.explanation.ur.technicalBreakdown}`);
        lines.push(`**How it works:** ${item.explanation.ur.howItWorks}`);
        lines.push(`**Root cause:** ${item.explanation.ur.rootCause}`);
        lines.push(`**Request/Response:** ${item.explanation.ur.requestResponseAnalysis}`);
        lines.push(`**Impact:** ${item.explanation.ur.impact}`);
        lines.push(`**Observations:** ${item.explanation.ur.observations}`, "");
      }

      if (item.workflow) {
        lines.push("### Reproduction Workflow (English)");
        lines.push(`**Logic:** ${item.workflow.en.logic}`);
        item.workflow.en.steps.forEach((s, i) => lines.push(`${i + 1}. ${s}`));
        if (item.workflow.en.checks?.length) {
          lines.push("**Checks:**");
          item.workflow.en.checks.forEach((c) => lines.push(`- ${c}`));
        }
        lines.push("");

        lines.push("### Reproduction Workflow (Roman Urdu)");
        lines.push(`**Logic:** ${item.workflow.ur.logic}`);
        item.workflow.ur.steps.forEach((s, i) => lines.push(`${i + 1}. ${s}`));
        if (item.workflow.ur.checks?.length) {
          lines.push("**Checks:**");
          item.workflow.ur.checks.forEach((c) => lines.push(`- ${c}`));
        }
        lines.push("");
      }

      if (item.notes) {
        lines.push(`**Notes:** ${item.notes}`, "");
      }
    }
  }

  return lines.join("\n");
}
