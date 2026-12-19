/**
 * scripts/backfill-finnrick-purity.ts
 * Fills lab_tests.purity_result for Finnrick tests (rows with finnrick_test_id).
 *
 * Finnrick's vendor table hides purity behind a login, but each public test
 * certificate page still states it in its summary line:
 *   og:description "… Result: PASS · Purity 99.9% · Fill -13% · Identity Pass …"
 * The certificate URL is /testing-certificate/<peptide-slug>/<vendor-slug>/<test-id>;
 * the peptide slug is derived from the stored name (several candidates tried).
 *
 * Tests with no purity on the certificate (identity fail, under review, endotoxin-
 * only) stay null — the Finnrick pass/fail rate already counts them in LV.
 * Plain fetch only (no puppeteer) — run after `npm run scrape:finnrick`.
 *
 * Run: npm run backfill:finnrick-purity
 *      npm run backfill:finnrick-purity -- zen-peptides loti-labs
 */

import { db } from "./lib/client.js";
import { sleep, log } from "./lib/scraper.js";

const SCRIPT = "backfill-finnrick-purity";
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

function kebab(s: string): string {
  return s.toLowerCase().replace(/\+/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

function peptideSlugs(name: string): string[] {
  const noParen = name.replace(/\s*\([^)]*\)/g, "");
  return [...new Set([kebab(name), kebab(noParen)])];
}

async function fetchCert(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(20000) });
    return res.ok ? await res.text() : null;
  } catch { return null; }
}

async function main() {
  const filter = process.argv.slice(2).filter((a) => !a.startsWith("-"));

  let vq = db.from("vendors").select("id, slug, finnrick_url").not("finnrick_url", "is", null);
  if (filter.length) vq = vq.in("slug", filter);
  const { data: vendors, error } = await vq;
  if (error || !vendors?.length) { log(SCRIPT, `No vendors: ${error?.message ?? "empty"}`); process.exit(1); }

  let filled = 0, noPurity = 0, notFound = 0;
  for (const v of vendors) {
    const finnrickSlug = new URL(v.finnrick_url!).pathname.split("/").filter(Boolean).pop()!;
    const { data: rows } = await db
      .from("lab_tests")
      .select("id, peptide_name, finnrick_test_id")
      .eq("vendor_id", v.id)
      .not("finnrick_test_id", "is", null)
      .is("purity_result", null)
      .neq("test_type", "Endotoxin");
    if (!rows?.length) continue;
    log(SCRIPT, `${v.slug}: ${rows.length} test(s) without purity`);

    for (const r of rows) {
      let html: string | null = null;
      for (const ps of peptideSlugs(r.peptide_name ?? "")) {
        html = await fetchCert(`https://www.finnrick.com/testing-certificate/${ps}/${finnrickSlug}/${r.finnrick_test_id}`);
        if (html) break;
      }
      if (!html) { notFound++; log(SCRIPT, `  ✗ ${r.peptide_name} ${r.finnrick_test_id}: certificate not found`); await sleep(500); continue; }

      const desc = html.match(/property="og:description" content="([^"]*)"/)?.[1] ?? "";
      const purity = desc.match(/Purity\s+([\d.]+)%/)?.[1];
      if (!purity) { noPurity++; await sleep(500); continue; }

      const { error: ue } = await db.from("lab_tests").update({ purity_result: Number(purity) }).eq("id", r.id);
      if (ue) log(SCRIPT, `  ✗ update ${r.id}: ${ue.message}`); else filled++;
      await sleep(500);
    }
  }
  log(SCRIPT, `Done. ${filled} filled, ${noPurity} certificate(s) state no purity, ${notFound} not found.`);
}

main();
