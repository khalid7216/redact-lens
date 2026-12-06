export interface ParsedRepo {
  owner: string;
  repo: string;
  branch?: string;
}

export interface DetailedParsedRepo extends ParsedRepo {
  scopePath?: string;
  autoOpenFile?: string;
  restSegments?: string[];
  mode?: "tree" | "blob";
}

export function parseRepoUrlDetailed(input: string): DetailedParsedRepo {
  const raw = input.trim();
  if (!raw) {
    throw new Error("Please enter a GitHub repository URL or owner/repo.");
  }

  let cleaned = raw
    .replace(/[?#].*$/, "")
    .replace(/^https?:\/\//i, "")
    .replace(/^www\./i, "")
    .replace(/\/+$/, "");

  if (cleaned.toLowerCase().startsWith("github.com/")) {
    cleaned = cleaned.slice("github.com/".length);
  }

  const parts = cleaned.split("/").filter(Boolean);
  if (parts.length < 2) {
    throw new Error(
      `Invalid GitHub repository URL: "${raw}". Expected owner/repo or https://github.com/owner/repo.`
    );
  }

  const owner = parts[0];
  const repo = parts[1].replace(/\.git$/i, "");

  if (parts.length >= 4 && (parts[2] === "tree" || parts[2] === "blob")) {
    const mode = parts[2] as "tree" | "blob";
    const branch = parts[3];
    const restSegments = parts.slice(4);

    if (mode === "tree") {
      const scopePath = restSegments.length > 0 ? restSegments.join("/") : undefined;
      return {
        owner,
        repo,
        branch,
        mode,
        scopePath,
        restSegments,
      };
    }

    // mode === "blob"
    const fullFile = restSegments.join("/");
    const parentSegments = restSegments.slice(0, -1);
    const scopePath = parentSegments.length > 0 ? parentSegments.join("/") : undefined;
    return {
      owner,
      repo,
      branch,
      mode,
      scopePath,
      autoOpenFile: fullFile || undefined,
      restSegments,
    };
  }

  return { owner, repo };
}

export function parseRepoUrl(input: string): ParsedRepo {
  const detailed = parseRepoUrlDetailed(input);
  return detailed.branch
    ? { owner: detailed.owner, repo: detailed.repo, branch: detailed.branch }
    : { owner: detailed.owner, repo: detailed.repo };
}
