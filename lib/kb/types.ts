export interface ExplanationSections {
  overview: string;
  technicalBreakdown: string;
  howItWorks: string;
  rootCause: string;
  requestResponseAnalysis: string;
  impact: string;
  observations: string;
}

export interface WorkflowSection {
  logic: string;
  steps: string[];
  checks?: string[];
}

export interface ApprovedExplanation {
  approvedAt: string;
  updatedAt: string;
  en: ExplanationSections;
  ur: ExplanationSections;
}

export interface ApprovedWorkflow {
  approvedAt: string;
  updatedAt: string;
  en: WorkflowSection;
  ur: WorkflowSection;
}

export interface KbEntry {
  id: string;
  repoKey: string;
  reportKey: string;
  title: string;
  sourceUrl?: string;
  program?: string;
  folder: string;
  tags: string[];
  explanation?: ApprovedExplanation;
  workflow?: ApprovedWorkflow;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface KbFile {
  version: 1;
  entries: KbEntry[];
}

export interface KbDraftLanguage {
  overview: string;
  technicalBreakdown: string;
  howItWorks: string;
  rootCause: string;
  requestResponseAnalysis: string;
  impact: string;
  observations: string;
  workflow: WorkflowSection;
}

export interface KbDraft {
  category: string;
  title: string;
  en: KbDraftLanguage;
  ur: KbDraftLanguage;
}
