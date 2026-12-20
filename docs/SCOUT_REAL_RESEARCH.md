# Scout Real Research (Tavily)

Status: draft PR. Nothing merged, deployed, or run live without
Christina's approval. `TAVILY_API_KEY` was added by Christina to
Supabase Edge Function secrets on 2026-12-20 (value never in chat
records used here, GitHub, or SQL). Pay-as-you-go must stay OFF in
Tavily: if free credits run out, Tavily errors and Scout stops.

## What it does

- New action `scout_web_research` + Boss `boss_verify_scout_research`.
  The daily queue scan is unchanged (`web_accessed:false`).
- One owner-approved task at a time, assigned to Scout/Scout Bot.
  Approval gate mirrors Tasky/Maily and is re-checked at execution.
- Queries come only from task title/category. Notes and
  expected_outcome are never sent to Tavily.
- Tavily basic search only: max 3 searches/task (3 credits),
  5 results/search, max 10 findings stored.
- Caps enforced in enqueue RPC + worker: 2 research tasks/day
  (America/Chicago), 800 credits/month ceiling (queued jobs reserve
  3 credits). Emergency Stop blocks enqueue/claim/complete.
- Findings are cited snippets only: title, URL, domain, reputable
  flag, snippet (≤500 chars), score, query, accessed_at. No URL or
  no snippet = no finding. Off-list domains are flagged for review,
  never trusted automatically. Nothing is published or sent.
- Boss verifies citations present/plausible, domain flags correct,
  caps and approval respected, `published:false`. Boss does not
  re-search and cannot prove a snippet true; Christina judges.

## Proof plan (after merge approval, in order)

1. Christina pastes migration in split steps (Sunny prepares parts),
   redeploys `bot_worker` single file (createClient import checked).
2. Pick ONE queued Scout task, approve research on it, enqueue:
   `{"action":"enqueue_scout_research","user_id":"<owner>","task_id":"<task>"}`
3. `run_queue`, then proof query: Scout completed with cited findings,
   Boss completed, parent `verified_by='Boss Bot'`.
4. Only then decide on remaining queued tasks (2/day cap applies).
