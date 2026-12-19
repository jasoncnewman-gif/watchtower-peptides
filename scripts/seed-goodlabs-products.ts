import { db } from "./lib/client.js";
import catalog from "./data/goodlabs-catalog.json" with { type: "json" };

// Full refresh of Goodlabs' products from scripts/data/goodlabs-catalog.json (see its
// source_notes for how it was extracted). Unlike the other seed scripts this one
// REPLACES the vendor's rows: the catalog is one product per (test, lab), and the
// pre-2026-12-19 rows mixed labs without saying which, so they can't be merged.
//
// Product names get a " — <Lab>" suffix; app/blood-tests/[slug]/page.tsx reads it as
// the Cart Builder group so a cart never mixes labs (a Goodlabs order goes to one).
// marker_map is exact raw-name -> biomarkers.name (no fuzzy matching; null = untracked).

async function main() {
  const { data: vendor } = await db.from("lab_vendors").select("id").eq("slug", catalog.vendor_slug).single();
  if (!vendor) throw new Error(`vendor ${catalog.vendor_slug} not found`);

  const { data: biomarkers } = await db.from("biomarkers").select("id, name");
  const idByName = new Map((biomarkers ?? []).map((b) => [b.name, b.id]));
  const markerMap = catalog.marker_map as Record<string, string | null>;
  for (const [raw, name] of Object.entries(markerMap)) {
    if (name && !idByName.has(name)) throw new Error(`marker_map: "${raw}" -> unknown biomarker "${name}"`);
  }

  const { error: delErr, count } = await db.from("vendor_test_products").delete({ count: "exact" }).eq("vendor_id", vendor.id);
  if (delErr) throw delErr;
  console.log(`removed ${count} existing Goodlabs products`);

  let matched = 0, unmatched = 0, inserted = 0;
  for (const p of catalog.products) {
    const { data: product, error } = await db
      .from("vendor_test_products")
      .insert({
        vendor_id: vendor.id,
        vendor_slug: p.slug,
        name: `${p.title} — ${p.lab}`,
        product_type: p.product_type,
        price_cents: p.price_cents,
        raw_marker_count: p.markers.length,
        source_url: p.source_url,
      })
      .select("id")
      .single();
    if (error || !product) throw new Error(`insert ${p.slug}: ${error?.message}`);

    const rows = p.markers.map((raw) => {
      const name = markerMap[raw] ?? null;
      const biomarker_id = name ? idByName.get(name)! : null;
      if (biomarker_id) matched++; else unmatched++;
      return { product_id: product.id, raw_marker_name: raw, biomarker_id };
    });
    const { error: mErr } = await db.from("vendor_test_product_markers").insert(rows);
    if (mErr) throw new Error(`markers ${p.slug}: ${mErr.message}`);
    inserted++;
  }
  console.log(`inserted ${inserted} products; marker rows matched=${matched} unmatched=${unmatched}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
