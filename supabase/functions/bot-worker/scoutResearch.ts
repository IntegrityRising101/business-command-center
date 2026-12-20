// Scout real research (Tavily) — pure logic, no I/O except injected fetch.
// HARD LINES: owner-approved task only (enforced in enqueue RPC + worker
// re-check), basic search only (1 credit each), caps below enforced in
// code AND in the enqueue RPC, findings are cited snippets only (no
// invented claims, no full-text republication), nothing is published,
// sent, or spent beyond the free Tavily allowance Christina controls
// (pay-as-you-go stays off in her Tavily account; if credits run out
// Tavily errors and Scout stops and reports).

export const SCOUT_RESEARCH_CAPS = {
  max_searches_per_task: 3,
  max_results_per_search: 5,
  max_findings: 10,
  max_tasks_per_day: 2,
  max_credits_per_month: 800,
  search_depth: "basic",
  credits_per_search: 1,
} as const;

// Reputable-domain preference: findings from these domains (or subdomains)
// are flagged reputable=true; anything else is kept but flagged for
// Christina's review, never trusted automatically.
export const SCOUT_REPUTABLE_DOMAINS = [
  "nimh.nih.gov", "samhsa.gov", "cdc.gov", "nih.gov", "pubmed.ncbi.nlm.nih.gov",
  "apa.org", "who.int", "thehotline.org", "988lifeline.org", "nami.org",
  "mentalhealth.gov", "hhs.gov", "va.gov", "mayoclinic.org",
  "clevelandclinic.org", "hopkinsmedicine.org", "harvard.edu",
] as const;

export interface ScoutResearchTask {
  id: string;
  title: string;
  category: string | null;
  assigned_to: string | null;
  approval_required: boolean;
  approval_status: string;
  owner_approved_at: string | null;
  owner_approved_by: string | null;
}

export interface ScoutFinding {
  title: string;
  url: string;
  domain: string;
  reputable: boolean;
  snippet: string;
  score: number | null;
  query: string;
  accessed_at: string;
}

export interface ScoutResearchEvidence {
  action: "scout_web_research";
  task_id: string;
  task_title: string;
  provider: "tavily";
  web_accessed: true;
  published: false;
  queries: string[];
  searches_used: number;
  credits_used: number;
  caps: typeof SCOUT_RESEARCH_CAPS;
  findings_count: number;
  reputable_count: number;
  flagged_count: number;
  findings: ScoutFinding[];
  researched_at: string;
}

export function scoutResearchIdempotencyKey(taskId: string): string {
  return `scout-research:${taskId}`;
}

export function isScoutResearchAssignee(assignedTo: string | null | undefined): boolean {
  if (!assignedTo) return false;
  return assignedTo.split(",")
    .map((x) => x.trim().replace(/\.+$/, "").toLowerCase())
    .some((x) => x === "scout" || x === "scout bot");
}

export function scoutApprovalGateOk(task: ScoutResearchTask, ownerId: string): boolean {
  return !task.approval_required ||
    (task.approval_status === "approved" &&
      task.owner_approved_by === ownerId &&
      Boolean(task.owner_approved_at));
}

// Queries come ONLY from the owner-approved task title/category.
// Task notes/expected_outcome are never sent to Tavily (private data).
export function buildScoutQueries(task: ScoutResearchTask): string[] {
  const title = task.title.replace(/\s+/g, " ").trim().slice(0, 200);
  const category = (task.category ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
  const queries = [
    title,
    category ? `${title} ${category} evidence guidance` : `${title} evidence guidance`,
    `${title} reputable sources support resources`,
  ];
  return [...new Set(queries.filter(Boolean))]
    .slice(0, SCOUT_RESEARCH_CAPS.max_searches_per_task);
}

export function domainOf(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    return u.hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

export function isReputableDomain(domain: string): boolean {
  return SCOUT_REPUTABLE_DOMAINS.some(
    (d) => domain === d || domain.endsWith(`.${d}`));
}

interface TavilyResult {
  title?: unknown;
  url?: unknown;
  content?: unknown;
  score?: unknown;
}

// Normalize one Tavily response into cited findings. A result without a
// valid URL or snippet is dropped: no source URL = no finding.
export function normalizeTavilyResults(
  payload: unknown,
  query: string,
  accessedAt: string,
): ScoutFinding[] {
  const results = (payload as { results?: unknown })?.results;
  if (!Array.isArray(results)) return [];
  const findings: ScoutFinding[] = [];
  for (const raw of results.slice(0, SCOUT_RESEARCH_CAPS.max_results_per_search)) {
    const r = raw as TavilyResult;
    const url = typeof r.url === "string" ? r.url.trim() : "";
    const domain = url ? domainOf(url) : null;
    const snippet = typeof r.content === "string"
      ? r.content.replace(/\s+/g, " ").trim().slice(0, 500)
      : "";
    if (!domain || !snippet) continue;
    findings.push({
      title: (typeof r.title === "string" && r.title.trim()
        ? r.title.trim()
        : domain).slice(0, 300),
      url,
      domain,
      reputable: isReputableDomain(domain),
      snippet,
      score: typeof r.score === "number" ? r.score : null,
      query,
      accessed_at: accessedAt,
    });
  }
  return findings;
}

export function buildScoutResearchEvidence(
  task: ScoutResearchTask,
  queries: string[],
  perQueryFindings: ScoutFinding[][],
  researchedAt: string,
): ScoutResearchEvidence {
  const seen = new Set<string>();
  const findings: ScoutFinding[] = [];
  for (const list of perQueryFindings) {
    for (const f of list) {
      if (seen.has(f.url)) continue;
      seen.add(f.url);
      findings.push(f);
      if (findings.length >= SCOUT_RESEARCH_CAPS.max_findings) break;
    }
    if (findings.length >= SCOUT_RESEARCH_CAPS.max_findings) break;
  }
  // Reputable sources first, then by score; stable for Boss re-checks.
  findings.sort((a, b) =>
    Number(b.reputable) - Number(a.reputable) ||
    (b.score ?? 0) - (a.score ?? 0) ||
    a.url.localeCompare(b.url));
  const searches = Math.min(queries.length, SCOUT_RESEARCH_CAPS.max_searches_per_task);
  return {
    action: "scout_web_research",
    task_id: task.id,
    task_title: task.title,
    provider: "tavily",
    web_accessed: true,
    published: false,
    queries: queries.slice(0, searches),
    searches_used: searches,
    credits_used: searches * SCOUT_RESEARCH_CAPS.credits_per_search,
    caps: SCOUT_RESEARCH_CAPS,
    findings_count: findings.length,
    reputable_count: findings.filter((f) => f.reputable).length,
    flagged_count: findings.filter((f) => !f.reputable).length,
    findings,
    researched_at: researchedAt,
  };
}

export interface ScoutResearchVerification {
  action: "boss_verify_scout_research";
  verified: boolean;
  verified_at: string;
  parent_job_id: string;
  findings_count: number | null;
  mismatches: string[];
}

// Boss verifies citations are present/plausible and caps/approval were
// respected. Boss does NOT re-search (no extra credits) and cannot prove
// a snippet is true; that judgment stays with Christina.
export function verifyScoutResearchEvidence(
  parentJobId: string,
  reported: unknown,
  freshTask: ScoutResearchTask | null,
  ownerId: string,
  verifiedAt: string,
): ScoutResearchVerification {
  const mismatches: string[] = [];
  const rep = (reported ?? {}) as Partial<ScoutResearchEvidence>;
  if (rep.action !== "scout_web_research") mismatches.push("evidence.action is not scout_web_research");
  if (rep.provider !== "tavily") mismatches.push("evidence.provider must be tavily");
  if (rep.web_accessed !== true) mismatches.push("evidence.web_accessed must be true");
  if (rep.published !== false) mismatches.push("evidence.published must be false (nothing auto-publishes)");
  if (!rep.researched_at) mismatches.push("evidence.researched_at missing");
  const searches = rep.searches_used ?? -1;
  if (searches < 1 || searches > SCOUT_RESEARCH_CAPS.max_searches_per_task) {
    mismatches.push(`searches_used ${searches} outside cap 1-${SCOUT_RESEARCH_CAPS.max_searches_per_task}`);
  }
  if (rep.credits_used !== searches * SCOUT_RESEARCH_CAPS.credits_per_search) {
    mismatches.push("credits_used does not equal basic searches used");
  }
  if (!Array.isArray(rep.queries) || rep.queries.length !== searches) {
    mismatches.push("queries list does not match searches_used");
  }
  const findings = Array.isArray(rep.findings) ? rep.findings : [];
  if (rep.findings_count !== findings.length) mismatches.push("findings_count does not match findings list");
  if (findings.length === 0) mismatches.push("no cited findings stored");
  if (findings.length > SCOUT_RESEARCH_CAPS.max_findings) mismatches.push("findings exceed cap");
  const urls = new Set<string>();
  for (const f of findings) {
    const domain = f?.url ? domainOf(f.url) : null;
    if (!domain) { mismatches.push(`finding without valid source URL: ${String(f?.title ?? "?")}`); continue; }
    if (urls.has(f.url)) mismatches.push(`duplicate source URL: ${f.url}`);
    urls.add(f.url);
    if (f.domain !== domain) mismatches.push(`domain mismatch for ${f.url}`);
    if (f.reputable !== isReputableDomain(domain)) mismatches.push(`reputable flag wrong for ${domain}`);
    if (!f.snippet || f.snippet.length > 500) mismatches.push(`snippet missing/oversized for ${f.url}`);
    if (!f.query || !(rep.queries ?? []).includes(f.query)) mismatches.push(`finding query not in queries for ${f.url}`);
    if (!f.accessed_at) mismatches.push(`accessed_at missing for ${f.url}`);
  }
  if (rep.reputable_count !== findings.filter((f) => f.reputable).length) {
    mismatches.push("reputable_count mismatch");
  }
  if (rep.flagged_count !== findings.filter((f) => !f.reputable).length) {
    mismatches.push("flagged_count mismatch");
  }
  if (!freshTask) {
    mismatches.push("task could not be re-read for approval check");
  } else {
    if (rep.task_id !== freshTask.id) mismatches.push("task_id mismatch");
    if (!isScoutResearchAssignee(freshTask.assigned_to)) {
      mismatches.push("task is no longer assigned to Scout");
    }
    if (!scoutApprovalGateOk(freshTask, ownerId)) {
      mismatches.push("owner-approval gate no longer passes");
    }
  }
  return {
    action: "boss_verify_scout_research",
    verified: mismatches.length === 0,
    verified_at: verifiedAt,
    parent_job_id: parentJobId,
    findings_count: rep.findings_count ?? null,
    mismatches,
  };
}
