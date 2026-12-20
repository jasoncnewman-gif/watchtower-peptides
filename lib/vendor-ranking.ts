import { unstable_cache } from "next/cache";
import { supabase, fetchAllRows } from "@/lib/supabase";
import { groupedSetCover, type CoverProduct } from "@/lib/set-cover";
import { toCoverProducts, type ProductRow } from "@/lib/cover-products";

// Cross-vendor ranking for a set of biomarkers (Protocol Builder, peptide Bloodwork tab).
//
// For vendors with a product catalog, coverage and price come from the same cheapest cart
// the vendor page's Cart Builder builds (groupedSetCover, add-on bases and lab groups
// included), so "covers 12 of 14 for $X" here matches what a buyer sees on that page.
// Order: weighted coverage (safety 1.5, efficacy 1.0 -- same weights as get_vendor_coverage),
// then cheapest cart. With a budget picked, vendors whose cart fits come first.
// Vendors without products (InsideTracker) fall back to get_vendor_coverage's numbers and
// have no cart price.

export type RankedVendor = {
  vendor_id: string;
  name: string;
  slug: string;
  clia_certified: boolean;
  entry_price_cents: number | null;
  markers_covered: number;
  coverage_pct: number;
  missing_markers: string[];
  cart_cost_cents: number | null;
  over_budget: boolean;
  affiliate_url: string | null;
  affiliate_program: boolean | null;
};

const BUDGET_CEILING: Record<string, number> = { low: 20000, mid: 50000 };

// Every vendor's Cart Builder products, keyed by vendor_id. Cached: ~2,800 products.
const getCoverProductsByVendor = unstable_cache(
  async (): Promise<Record<string, CoverProduct[]>> => {
    const rows = await fetchAllRows<ProductRow & { vendor_id: string }>((from, to) =>
      supabase
        .from("vendor_test_products")
        .select("id, vendor_id, name, product_type, price_cents, vendor_test_product_markers(biomarker_id)")
        .not("price_cents", "is", null)
        .order("id")
        .range(from, to),
      500
    );
    const byVendor: Record<string, ProductRow[]> = {};
    for (const r of rows) (byVendor[r.vendor_id] ??= []).push(r);
    return Object.fromEntries(Object.entries(byVendor).map(([v, list]) => [v, toCoverProducts(list)]));
  },
  ["blood-test-cover-products"],
  { revalidate: 3600 }
);

type CoverageRpcRow = {
  vendor_id: string; name: string; slug: string; clia_certified: boolean; entry_price_cents: number | null;
  true_annual_cost_cents: number | null; markers_covered: number; weighted_score: number | string;
  missing_markers: string[]; affiliate_url: string | null; affiliate_program: boolean | null;
};

export async function rankVendors(biomarkerIds: string[], budgetTier = "any"): Promise<RankedVendor[]> {
  if (biomarkerIds.length === 0) return [];
  const [{ data: rpcRows, error }, { data: bms }, cartsByVendor] = await Promise.all([
    supabase.rpc("get_vendor_coverage", { biomarker_ids: biomarkerIds, budget_tier: "any" }),
    supabase.from("biomarkers").select("id, name, tier").in("id", biomarkerIds),
    getCoverProductsByVendor(),
  ]);
  if (error) throw new Error(error.message);
  const bmById = new Map((bms ?? []).map((b) => [b.id as string, b as { name: string; tier: number }]));
  const weight = (id: string) => ({ 1: 1.5, 2: 1 } as Record<number, number>)[bmById.get(id)?.tier ?? 0] ?? 0;
  const ceiling = BUDGET_CEILING[budgetTier] ?? Infinity;

  const ranked = ((rpcRows ?? []) as CoverageRpcRow[]).map((v) => {
    const products = cartsByVendor[v.vendor_id];
    let covered: number, weighted: number, missing: string[], cost: number | null;
    if (products?.length) {
      const cart = groupedSetCover(biomarkerIds, products, "targeted");
      const coveredSet = new Set(cart.coveredBiomarkerIds);
      covered = coveredSet.size;
      weighted = cart.coveredBiomarkerIds.reduce((s, id) => s + weight(id), 0);
      missing = biomarkerIds.filter((id) => !coveredSet.has(id)).map((id) => bmById.get(id)?.name ?? "").filter(Boolean);
      cost = covered > 0 ? cart.totalCents : null;
    } else {
      covered = v.markers_covered;
      weighted = Number(v.weighted_score);
      missing = v.missing_markers ?? [];
      cost = null;
    }
    const overBudget = cost !== null ? cost > ceiling : (v.true_annual_cost_cents ?? 0) > ceiling;
    return {
      row: {
        vendor_id: v.vendor_id,
        name: v.name,
        slug: v.slug,
        clia_certified: v.clia_certified,
        entry_price_cents: v.entry_price_cents,
        markers_covered: covered,
        coverage_pct: Math.round((1000 * covered) / biomarkerIds.length) / 10,
        missing_markers: missing,
        cart_cost_cents: cost,
        over_budget: overBudget,
        affiliate_url: v.affiliate_url,
        affiliate_program: v.affiliate_program,
      },
      weighted,
    };
  });

  ranked.sort((a, b) =>
    (budgetTier in BUDGET_CEILING ? Number(a.row.over_budget) - Number(b.row.over_budget) : 0) ||
    b.weighted - a.weighted ||
    (a.row.cart_cost_cents ?? Infinity) - (b.row.cart_cost_cents ?? Infinity) ||
    a.row.name.localeCompare(b.row.name)
  );
  return ranked.map((r) => r.row);
}
