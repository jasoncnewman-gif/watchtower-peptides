import { db } from "./lib/client.js";
import { fetchAllRows } from "../lib/supabase.js";
import { SHARED_MARKER_RULES, sharedMatch } from "./lib/marker-rules.js";

// Rebuilds vendor_biomarker_coverage (what the cross-vendor ranking RPC get_vendor_coverage
// reads) from the product catalogs (vendor_test_products + markers), so the ranking and the
// vendor pages agree. Run after any seed-*-products script.
//
//   npm run rebuild:coverage            # dry run: per-vendor diff vs. the current table
//   npm run rebuild:coverage -- --apply # write
//
// Step 1 fills unmatched marker rows using the shared rules in scripts/lib/marker-rules.ts.
// Step 2, per vendor that has products (vendors with none, e.g. InsideTracker, keep their rows):
//   included    = in any product you can buy on its own (not an " (add-on…)")
//                 tier_price_cents = cheapest such product; addon_cost_cents = cheapest
//                 single test (ala-carte) containing it, used for the "buy it elsewhere" hints
//   addon       = only in add-ons; addon_cost_cents = cheapest add-on
//   unavailable = in none of the vendor's products
// specimen_type and accuracy_flag are kept from the existing row.

const APPLY = process.argv.includes("--apply");
// For rows the table doesn't have yet; existing rows keep their specimen_type.
const DEFAULT_SPECIMEN: Record<string, string> = { Ketones: "urine", "Fecal Calprotectin": "stool" };
const isAddOn = (name: string) => / \(add-on( for .+)?\)$/.test(name);

type Marker = { id: string; raw_marker_name: string; biomarker_id: string | null };
type Product = { id: string; vendor_id: string; name: string; product_type: string; price_cents: number | null; vendor_test_product_markers: Marker[] };

async function fetchProducts(): Promise<Product[]> {
  const out: Product[] = [];
  for (let from = 0; ; from += 200) {
    const { data, error } = await db
      .from("vendor_test_products")
      .select("id, vendor_id, name, product_type, price_cents, vendor_test_product_markers(id, raw_marker_name, biomarker_id)")
      .order("id")
      .range(from, from + 199);
    if (error) throw error;
    out.push(...(data as Product[]));
    if (data!.length < 200) return out;
  }
}

async function main() {
  const { data: biomarkers, error: bErr } = await db.from("biomarkers").select("id, name");
  if (bErr) throw bErr;
  const idByName = new Map(biomarkers!.map((b) => [b.name, b.id]));
  const nameById = new Map(biomarkers!.map((b) => [b.id, b.name]));
  for (const r of SHARED_MARKER_RULES) if (!idByName.has(r.biomarker)) throw new Error(`rule -> unknown biomarker "${r.biomarker}"`);

  const products = await fetchProducts();

  // Step 1: shared rules for unmatched rows
  const fills = new Map<string, string[]>(); // biomarker_id -> marker row ids
  for (const p of products) {
    const raws = p.vendor_test_product_markers.map((m) => m.raw_marker_name);
    for (const m of p.vendor_test_product_markers) {
      if (m.biomarker_id) continue;
      const name = sharedMatch(m.raw_marker_name, raws, p.name);
      if (!name) continue;
      const id = idByName.get(name)!;
      m.biomarker_id = id;
      (fills.get(id) ?? fills.set(id, []).get(id)!).push(m.id);
    }
  }
  const fillCount = [...fills.values()].reduce((n, ids) => n + ids.length, 0);
  console.log(`step 1: ${fillCount} unmatched marker rows matched by shared rules`);

  // Step 2: coverage per vendor
  const { data: vendors } = await db.from("lab_vendors").select("id, slug");
  const { data: tiers } = await db.from("vendor_tiers").select("id, vendor_id, price_cents");
  // Paged: 13 vendors x 84 biomarkers is past PostgREST's silent 1,000-row cap.
  const existing = await fetchAllRows<{ vendor_id: string; biomarker_id: string; status: string; specimen_type: string; accuracy_flag: string | null }>((from, to) =>
    db.from("vendor_biomarker_coverage").select("vendor_id, biomarker_id, status, specimen_type, accuracy_flag").order("id").range(from, to));
  const existingKey = new Map(existing.map((r) => [`${r.vendor_id}:${r.biomarker_id}`, r]));

  const upserts: Record<string, unknown>[] = [];
  for (const v of vendors ?? []) {
    const vp = products.filter((p) => p.vendor_id === v.id && p.price_cents !== null);
    if (vp.length === 0) { console.log(`${v.slug}: no products, left as is`); continue; }
    const gained: string[] = [], lost: string[] = [];
    let included = 0;
    for (const [bid, bname] of nameById) {
      const has = vp.filter((p) => p.vendor_test_product_markers.some((m) => m.biomarker_id === bid));
      const standalone = has.filter((p) => !isAddOn(p.name)).sort((a, b) => a.price_cents! - b.price_cents!);
      const addons = has.filter((p) => isAddOn(p.name)).sort((a, b) => a.price_cents! - b.price_cents!);
      const single = standalone.find((p) => p.product_type === "ala-carte");
      const status = standalone.length ? "included" : addons.length ? "addon" : "unavailable";
      const via = standalone[0] ?? addons[0];
      const tierPrice = standalone[0]?.price_cents ?? null;
      const tierMatches = (tiers ?? []).filter((t) => t.vendor_id === v.id && tierPrice !== null && t.price_cents === tierPrice);
      const prev = existingKey.get(`${v.id}:${bid}`);
      if (status === "included") included++;
      if (status === "included" && prev?.status !== "included") gained.push(bname);
      if (status !== "included" && prev?.status === "included") lost.push(`${bname}${status === "addon" ? " (now add-on)" : ""}`);
      upserts.push({
        vendor_id: v.id,
        biomarker_id: bid,
        status,
        tier_id: tierMatches.length === 1 ? tierMatches[0].id : null,
        tier_price_cents: tierPrice,
        addon_cost_cents: status === "addon" ? addons[0].price_cents : single?.price_cents ?? null,
        specimen_type: prev?.specimen_type ?? DEFAULT_SPECIMEN[bname] ?? "blood",
        accuracy_flag: prev?.accuracy_flag ?? null,
        notes: via ? `From catalog (rebuild-coverage): cheapest via "${via.name}"` : "Not in vendor catalog (rebuild-coverage)",
        updated_at: new Date().toISOString(),
      });
    }
    console.log(`${v.slug}: included ${included}/${nameById.size}` +
      (gained.length ? `\n  + ${gained.join(", ")}` : "") +
      (lost.length ? `\n  - ${lost.join(", ")}` : ""));
  }

  if (!APPLY) { console.log("\ndry run -- pass --apply to write"); return; }

  for (const [bid, ids] of fills) {
    for (let i = 0; i < ids.length; i += 200) {
      const { error } = await db.from("vendor_test_product_markers").update({ biomarker_id: bid }).in("id", ids.slice(i, i + 200));
      if (error) throw error;
    }
  }
  for (let i = 0; i < upserts.length; i += 500) {
    const { error } = await db.from("vendor_biomarker_coverage").upsert(upserts.slice(i, i + 500), { onConflict: "vendor_id,biomarker_id" });
    if (error) throw error;
  }
  console.log(`\nwrote ${fillCount} marker matches and ${upserts.length} coverage rows`);
}

main().catch((e) => { console.error(e); process.exit(1); });
