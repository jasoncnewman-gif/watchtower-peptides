import { NextResponse } from "next/server";
import { rankVendors } from "@/lib/vendor-ranking";

// POST { biomarkerIds: string[], budgetTier?: "any" | "low" | "mid" | "high" } -> RankedVendor[]
// Server-side because ranking prices every vendor's cheapest cart (lib/vendor-ranking.ts),
// which needs the full product catalog -- too much to ship to the browser.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BUDGETS = new Set(["any", "low", "mid", "high"]);

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const ids = body?.biomarkerIds;
  const budget = body?.budgetTier ?? "any";
  if (!Array.isArray(ids) || ids.length > 200 || !ids.every((id) => typeof id === "string" && UUID_RE.test(id)) || !BUDGETS.has(budget)) {
    return NextResponse.json({ error: "biomarkerIds must be up to 200 UUIDs; budgetTier any|low|mid|high" }, { status: 400 });
  }
  try {
    return NextResponse.json(await rankVendors(ids, budget));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "ranking failed" }, { status: 500 });
  }
}
