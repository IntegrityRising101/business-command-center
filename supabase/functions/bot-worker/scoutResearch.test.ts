// Deno tests for Scout real research pure logic.
// Run: deno test scoutResearch.test.ts
import {
  buildScoutQueries,
  buildScoutResearchEvidence,
  isReputableDomain,
  normalizeTavilyResults,
  scoutApprovalGateOk,
  verifyScoutResearchEvidence,
  type ScoutResearchTask,
} from "./scoutResearch.ts";

function assert(cond: unknown, msg: string) {
  if (!cond) throw new Error(msg);
}
function eq(a: unknown, b: unknown, msg: string) {
  if (JSON.stringify(a) !== JSON.stringify(b)) {
    throw new Error(`${msg}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`);
  }
}

const owner = "11111111-1111-1111-1111-111111111111";
const task: ScoutResearchTask = {
  id: "22222222-2222-2222-2222-222222222222",
  title: "Research winter depression support",
  category: "Mental Health",
  assigned_to: "Scout Bot",
  approval_required: true,
  approval_status: "approved",
  owner_approved_at: "2026-12-20T00:00:00Z",
  owner_approved_by: owner,
};
const at = "2026-12-20T12:00:00Z";

Deno.test("queries capped at 3, title/category only", () => {
  const q = buildScoutQueries(task);
  eq(q.length, 3, "3 queries");
  assert(q[0].includes("winter depression"), "title in query");
});

Deno.test("approval gate", () => {
  assert(scoutApprovalGateOk(task, owner), "approved passes");
  assert(!scoutApprovalGateOk({ ...task, approval_status: "pending" }, owner), "pending refused");
  assert(scoutApprovalGateOk({ ...task, approval_required: false, approval_status: "not_required" }, owner), "not required passes");
});

Deno.test("normalize drops uncited, flags domains", () => {
  const f = normalizeTavilyResults({ results: [
    { title: "NIMH", url: "https://www.nimh.nih.gov/health", content: "  cited   snippet ", score: 0.9 },
    { title: "Blog", url: "https://example.com/post", content: "snippet", score: 0.5 },
    { title: "No URL", content: "snippet" },
    { title: "No snippet", url: "https://cdc.gov/x", content: "" },
  ] }, "q1", at);
  eq(f.length, 2, "only cited kept");
  assert(f[0].reputable && f[0].domain === "nimh.nih.gov", "reputable");
  assert(!f[1].reputable, "off-list flagged");
  assert(isReputableDomain("sub.samhsa.gov"), "subdomain reputable");
});

Deno.test("evidence + Boss verify pass, tamper fails", () => {
  const queries = buildScoutQueries(task);
  const per = queries.map((q, i) => normalizeTavilyResults({ results: [
    { title: `S${i}`, url: `https://www.cdc.gov/page${i}`, content: "snippet text", score: 0.8 },
  ] }, q, at));
  const ev = buildScoutResearchEvidence(task, queries, per, at);
  eq(ev.searches_used, 3, "searches");
  eq(ev.credits_used, 3, "credits");
  eq(ev.findings_count, 3, "findings");
  assert(ev.web_accessed && !ev.published, "hard lines");
  const ok = verifyScoutResearchEvidence("parent", ev, task, owner, at);
  assert(ok.verified, `verified: ${ok.mismatches.join(";")}`);
  const bad = verifyScoutResearchEvidence("parent",
    { ...ev, findings: [{ ...ev.findings[0], reputable: false }, ...ev.findings.slice(1)] },
    task, owner, at);
  assert(!bad.verified, "tampered flag refused");
  const unapproved = verifyScoutResearchEvidence("parent", ev,
    { ...task, approval_status: "pending" }, owner, at);
  assert(!unapproved.verified, "unapproved refused");
});
