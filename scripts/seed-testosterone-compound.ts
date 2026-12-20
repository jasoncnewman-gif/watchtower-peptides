import { db } from "./lib/client.js";

// Testosterone as a selectable compound in the blood-test builders (Protocol Builder, vendor
// Cart Builder). Not a peptide: category "compound" keeps it off /peptides, its own detail
// page, the sitemap, the About count and research cross-links -- it exists only so peptide
// users who also run TRT can include its monitoring markers.
//
// Markers follow the Endocrine Society's 2018 testosterone-therapy guideline (Bhasin et al.,
// J Clin Endocrinol Metab 2018;103:1715): testosterone and hematocrit at baseline, 3-6 months,
// then yearly; PSA in men 40-69 at higher risk / 55-69; hematocrit above 54% means pausing.
// Idempotent: upserts the row and its marker pairings.

const MARKERS: [biomarker: string, tier: "safety" | "efficacy" | "advanced", priority: number, note: string][] = [
  ["CBC with Differential", "safety", 1, "Hematocrit: erythrocytosis is TRT's most common serious side effect. Endocrine Society guidance is to pause therapy above 54%."],
  ["PSA", "safety", 1, "Baseline, then at 3-12 months, in men 40+ at higher risk or 55-69 (Endocrine Society)."],
  ["Lipid Panel", "safety", 2, "HDL often falls on testosterone."],
  ["Estradiol", "safety", 2, "Testosterone converts to estradiol; high levels drive water retention and breast tissue growth."],
  ["Testosterone (Total)", "efficacy", 1, "Confirms dosing: aim for mid-normal, measured midway between injections."],
  ["Testosterone (Free)", "efficacy", 2, "The active fraction; most useful when SHBG is high or low."],
  ["SHBG", "efficacy", 2, "Sets how much total testosterone is free."],
  ["LH", "efficacy", 3, "Suppressed by outside testosterone; a fertility signal."],
  ["FSH", "efficacy", 3, "Suppressed by outside testosterone; tracks sperm production."],
  ["Prolactin", "advanced", 4, "Worth checking if libido stays low despite good levels."],
  ["ApoB", "advanced", 4, "Fuller picture of cardiovascular risk than the lipid panel alone."],
];

async function main() {
  const { data: peptide, error } = await db
    .from("peptides")
    .upsert(
      {
        slug: "testosterone",
        name: "Testosterone",
        category: "compound",
        fda_status: "approved",
        description: "Not a peptide. Listed so the blood-test builders can include the markers to monitor on testosterone therapy.",
        updated_at: new Date().toISOString(),
      },
      { onConflict: "slug" }
    )
    .select("id")
    .single();
  if (error || !peptide) throw new Error(`peptide upsert: ${error?.message}`);

  const { data: bms } = await db.from("biomarkers").select("id, name").in("name", MARKERS.map((m) => m[0]));
  const idByName = new Map((bms ?? []).map((b) => [b.name, b.id]));
  const rows = MARKERS.map(([name, monitoring_tier, priority, clinical_note]) => {
    const biomarker_id = idByName.get(name);
    if (!biomarker_id) throw new Error(`unknown biomarker "${name}"`);
    return { peptide_id: peptide.id, biomarker_id, monitoring_tier, priority, clinical_note };
  });
  const { error: mErr } = await db.from("peptide_biomarkers").upsert(rows, { onConflict: "peptide_id,biomarker_id" });
  if (mErr) throw mErr;
  console.log(`testosterone: ${rows.length} marker pairings`);
}

main().catch((e) => { console.error(e); process.exit(1); });
