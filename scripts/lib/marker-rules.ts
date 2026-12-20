// Shared raw-marker -> biomarkers.name rules, applied across ALL lab vendors by
// scripts/rebuild-coverage.ts to marker rows the per-vendor seed left unmatched.
// They never override a seed's own match.
//
// Conventions (one set for every vendor, so the cross-vendor ranking compares like with like):
// - Fasting/AM/serum qualifiers are draw instructions, not different assays: bare
//   "Glucose" -> Fasting Glucose, "Insulin" -> Fasting Insulin, "Cortisol" -> Cortisol (AM),
//   serum/plasma "Zinc"/"Copper" -> Serum Zinc/Copper. RBC/whole-blood zinc & copper are not.
// - Lipid Panel is credited by Total Cholesterol (every standard lipid panel reports it),
//   or by LDL when the same product also has HDL and triglycerides (Jinfiniti lists
//   only those three) -- never by a lone HDL/LDL/triglyceride test.
// - CBC with Differential: full-CBC names and the WBC count (same aggregate convention
//   the Everlywell/Superpower seeds use for CBC components).
// - Names that also appear in urinalysis ("Glucose", WBC, "Osmolality") get a guard so
//   urine results don't count as blood markers. Ketones are the exception: urine ketones
//   count (the July table's convention; those rows carry specimen_type "urine").
// Exact (anchored, case-insensitive) matches only -- no fuzzy matching.

type Guard = "not-urine-only" | "with-hdl-tg";
type Rule = { biomarker: string; re: RegExp; guard?: Guard };

export const SHARED_MARKER_RULES: Rule[] = [
  { biomarker: "Lipid Panel", re: /^(total cholesterol|cholesterol(,? total)?|cholesterol \(components not itemized\)|total cholesterol, hdl, ldl, vldl, triglycerides|lipid panel( \(.*\))?)$/i },
  { biomarker: "Lipid Panel", re: /^ldl( cholesterol)?$/i, guard: "with-hdl-tg" },
  { biomarker: "Fasting Glucose", re: /^(glucose|glucose, fasting|fasting glucose|blood glucose)$/i, guard: "not-urine-only" },
  { biomarker: "Fasting Insulin", re: /^(insulin|insulin, intact|insulin\.intact|fasting insulin)$/i },
  { biomarker: "CBC with Differential", re: /^(complete blood count( \(cbc\))?( with .*)?|cbc w(ith|\/) differential.*|white blood cell( \(wbc\))? count( \(wbc\))?|white blood count \(wbc\)|white blood cells( \(wbc\))?,?)$/i, guard: "not-urine-only" },
  { biomarker: "Serum Zinc", re: /^zinc(, (plasma|serum))?$/i },
  { biomarker: "Serum Copper", re: /^copper(, (plasma|serum))?$/i },
  { biomarker: "TIBC", re: /^(tibc|iron binding capacity|iron and total iron binding capacity \(tibc\) panel)$/i },
  { biomarker: "Ketones", re: /^(ketones|urine ketones|ketones, (blood|urine)|beta-hydroxybutyrate)$/i },
  { biomarker: "Biological Age Score", re: /^biological age$/i },
  { biomarker: "Sodium", re: /^sodium$/i },
  { biomarker: "eGFR", re: /^(glomerular filtration rate|estimated glomerular filtration rate.*|egfr \(.*\)|cystatin c.based egfr)$/i },
  { biomarker: "Cortisol (AM)", re: /^cortisol(,| total|, total|, am)?$/i },
  { biomarker: "Growth Hormone (Fasting)", re: /^(growth hormone \(gh\)|growth hormone, serum|hgh|human growth hormone)$/i },
  { biomarker: "HOMA-IR", re: /^homa2?-ir$/i },
  { biomarker: "Testosterone (Total)", re: /^testosterone, total( \(lc\/ms\))?$/i },
  { biomarker: "Testosterone (Free)", re: /^testosterone, free$/i },
  { biomarker: "TSH", re: /^(tsh \(thyroid-stimulating hormone\)|thyroid-stimulating hormone \(tsh\))$/i },
  { biomarker: "Free T4", re: /^(free thyroxine \(free t4\)(, if tsh is out of range)?|free t4 \(thyroxine\), dialysis)$/i },
  { biomarker: "Free T3", re: /^triiodothyronine, free \(free t3\)$/i },
  { biomarker: "Estradiol", re: /^estradiol \(e2\)(, ultrasensitive)?$/i },
  { biomarker: "FSH", re: /^follicle-stimulating hormone \(fsh\)$/i },
  { biomarker: "LH", re: /^luteinizing hormone \(lh\)$/i },
  { biomarker: "SHBG", re: /^sex hormone-binding globulin \(shbg\)$/i },
  { biomarker: "IGF-1", re: /^insulin-like growth factor 1 \(igf-1\)$/i },
  { biomarker: "IGFBP-3", re: /^insulin-like growth factor binding protein 3 \(igfbp-3\)$/i },
  { biomarker: "IL-6", re: /^interleukin-6 \(il-6\)$/i },
  { biomarker: "HbA1c", re: /^hemoglobin a1c \(hba1c\)$/i },
  { biomarker: "CRP (standard)", re: /^(crp|c-reactive protein \(crp\))$/i },
  { biomarker: "hs-CRP", re: /^c-reactive protein, high sensitivity \(hs-crp\)$/i },
  { biomarker: "BUN", re: /^blood urea nitrogen \(bun\)$/i },
  { biomarker: "GGT", re: /^gamma-glutamyl transferase \(ggt\)$/i },
  { biomarker: "ESR", re: /^erythrocyte sedimentation rate( \(esr\))?$/i },
  { biomarker: "Ceruloplasmin", re: /^ceruloplasmin$/i },
  { biomarker: "Calcitonin", re: /^calcitonin$/i },
  { biomarker: "Citrulline", re: /^citrulline$/i },
  { biomarker: "CoQ10", re: /^coenzyme q10 \(coq10\)$/i },
  { biomarker: "Collagen Biomarkers (CTX/P1NP)", re: /^collagen type i c-telopeptide \(ctx\)$/i },
  { biomarker: "Fibrinogen", re: /^fibrinogen( activity)?$/i },
  { biomarker: "Glucagon", re: /^glucagon$/i },
  { biomarker: "Osmolality", re: /^osmolality$/i, guard: "not-urine-only" },
  { biomarker: "Pre-Albumin", re: /^prealbumin( \(transthyretin\))?$/i },
  { biomarker: "Procalcitonin", re: /^procalcitonin \(pct\)$/i },
  { biomarker: "VEGF", re: /^vascular endothelial growth factor \(vegf\)$/i },
  { biomarker: "ACTH", re: /^adrenocorticotropic hormone \(acth\)$/i },
  { biomarker: "BNP/NT-proBNP", re: /^(b-type natriuretic peptide \(bnp\)|n-terminal pro b-type natriuretic peptide \(nt-probnp\))$/i },
  { biomarker: "Lp(a)", re: /^lipoprotein\(a\) \(lp\(a\)\)$/i },
  { biomarker: "ApoB", re: /^apolipoprotein b \(apo b\)$/i },
  { biomarker: "Creatine Kinase", re: /^creatine kinase( \(ck\), total)?$/i },
  { biomarker: "DHEA-S", re: /^dhea-sulfate \(dhea-s\)$/i },
  { biomarker: "PSA", re: /^psa( total)?$/i },
  { biomarker: "Immunoglobulins (IgG/IgM/IgA)", re: /^(immunoglobulin [agm]( \(ig[agm]\))?|ig[agm]( \(serum\))?)$/i },
  { biomarker: "Leptin", re: /^leptin$/i },
  { biomarker: "Fecal Calprotectin", re: /^calprotectin, fecal$/i },
  { biomarker: "Serotonin Metabolites (5-HIAA)", re: /^5-hydroxyindoleacetic \(5-hiaa\).*$/i },
  { biomarker: "Prolactin", re: /^(prolactin, monomeric|monomeric prolactin)$/i },
];

const URINALYSIS_RE = /^(specific gravity|leukocyte esterase|nitrite|urine .*)$/i;
const BLOOD_CHEM_RE = /^(sodium|creatinine|bun|blood urea nitrogen.*|albumin|alt|ast|potassium|calcium|chloride)$/i;

// productMarkers: every raw marker name in the same product (for the urine guards).
export function sharedMatch(raw: string, productMarkers: string[], productName: string): string | null {
  const name = raw.trim();
  const rule = SHARED_MARKER_RULES.find((r) => r.re.test(name));
  if (!rule) return null;
  if (rule.guard) {
    const hasUA = /urin/i.test(productName) || productMarkers.some((m) => URINALYSIS_RE.test(m.trim()));
    const hasBlood = productMarkers.some((m) => BLOOD_CHEM_RE.test(m.trim()));
    if (rule.guard === "with-hdl-tg" && !(productMarkers.some((m) => /^hdl( cholesterol)?$/i.test(m.trim())) && productMarkers.some((m) => /^triglycerides?$/i.test(m.trim())))) return null;
    if (rule.guard === "not-urine-only" && hasUA && !hasBlood) return null;
  }
  return rule.biomarker;
}
