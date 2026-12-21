import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";
import { supabase } from "@/lib/supabase";
import { TRUST_TIER_LABEL, labTestNames, type Lab } from "@/lib/labs";
import { truncateDescription } from "@/lib/utils";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const { data } = await supabase.from("labs").select("name, bottom_line").eq("slug", slug).maybeSingle();

  if (!data) return { title: "Lab Not Found" };

  const title = `Is ${data.name} Legit? Lab Review & COA Check`;
  const desc = truncateDescription(data.bottom_line);

  return {
    title,
    description: desc,
    alternates: { canonical: `/labs/${slug}` },
    openGraph: { title, description: desc },
    twitter: { card: "summary_large_image", title, description: desc },
  };
}

export async function generateStaticParams() {
  const { data } = await supabase.from("labs").select("slug");
  return (data ?? []).map((l) => ({ slug: l.slug }));
}

function Section({ heading, children }: { heading: string; children: React.ReactNode }) {
  return (
    <div className="mb-8">
      <h2 className="text-sm font-semibold tracking-widest uppercase mb-3" style={{ color: "#5BA4C4" }}>
        {heading}
      </h2>
      <p className="text-base leading-relaxed" style={{ color: "#1D1D1F" }}>
        {typeof children === "string" ? linkify(children) : children}
      </p>
    </div>
  );
}

// Turns bare https URLs in narrative text into source links (shown as host + path).
function linkify(text: string): React.ReactNode[] {
  return text.split(/(https:\/\/[^\s)]+[^\s).,;:])/g).map((part, i) =>
    part.startsWith("https://") ? (
      <a key={i} href={part} target="_blank" rel="noopener noreferrer" className="underline" style={{ color: "#5BA4C4" }}>
        {part.replace(/^https:\/\/(www\.)?/, "")}
      </a>
    ) : (
      part
    )
  );
}

type CertRow = {
  peptide_name: string | null;
  purity_result: number | null;
  test_date: string | null;
  difference_pct: number | null;
  vendors: { name: string; slug: string } | null;
};

type CertStats = {
  count: number;
  vendorCount: number;
  peptideCount: number;
  topPeptides: [string, number][];
  purityMedian: number | null;
  purityMin: number | null;
  pctAtLeast99: number | null;
  firstDate: string | null;
  lastDate: string | null;
  // Only when at least 10 certificates report quantity vs. label claim.
  quantityMedianOff: number | null;
  quantityCount: number;
};

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// Summary of the certificates (lab_tests rows) Watchtower has collected from this lab.
function certStats(rows: CertRow[]): CertStats | null {
  if (rows.length === 0) return null;
  const purity = rows.map((r) => r.purity_result).filter((x): x is number => x !== null);
  const dates = rows.map((r) => r.test_date).filter((x): x is string => !!x).sort();
  const qty = rows.map((r) => r.difference_pct).filter((x): x is number => x !== null).map(Math.abs);
  // Vendors name the same peptide with sizes and casing ("epitalon 10mg", "Epitalon"):
  // count by a normalized key, display the most common spelling.
  const byPeptide = new Map<string, number>();
  const spellings = new Map<string, Map<string, number>>();
  for (const r of rows) {
    if (!r.peptide_name) continue;
    const name = r.peptide_name.replace(/\s*\d+(\.\d+)?\s*(mg|mcg|iu|ml)\b.*$/i, "").trim();
    const key = name.toLowerCase().replace(/[^a-z0-9]/g, ""); // "bpc 157" = "BPC-157"
    byPeptide.set(key, (byPeptide.get(key) ?? 0) + 1);
    const sp = spellings.get(key) ?? new Map<string, number>();
    sp.set(name, (sp.get(name) ?? 0) + 1);
    spellings.set(key, sp);
  }
  const display = (key: string) => [...spellings.get(key)!].sort((a, b) => b[1] - a[1])[0][0];
  return {
    count: rows.length,
    vendorCount: new Set(rows.map((r) => r.vendors?.slug).filter(Boolean)).size,
    peptideCount: byPeptide.size,
    topPeptides: [...byPeptide].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, n]) => [display(k), n] as [string, number]),
    purityMedian: purity.length ? median(purity) : null,
    purityMin: purity.length ? Math.min(...purity) : null,
    pctAtLeast99: purity.length ? Math.round((100 * purity.filter((x) => x >= 99).length) / purity.length) : null,
    firstDate: dates[0] ?? null,
    lastDate: dates[dates.length - 1] ?? null,
    quantityMedianOff: qty.length >= 10 ? median(qty) : null,
    quantityCount: qty.length,
  };
}

const monthYear = (d: string) => new Date(d).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });

function CertificateStats({ labName, stats }: { labName: string; stats: CertStats }) {
  const tiles: [string, string][] = [
    ["Certificates collected", stats.count.toLocaleString()],
    ["Vendors", String(stats.vendorCount)],
    ["Peptides tested", String(stats.peptideCount)],
  ];
  if (stats.purityMedian !== null) tiles.push(["Median purity reported", `${stats.purityMedian.toFixed(2)}%`]);
  if (stats.purityMin !== null) tiles.push(["Lowest purity reported", `${stats.purityMin.toFixed(2)}%`]);
  if (stats.pctAtLeast99 !== null) tiles.push(["At 99% purity or higher", `${stats.pctAtLeast99}%`]);
  if (stats.quantityMedianOff !== null) tiles.push(["Median gap from label dose", `${stats.quantityMedianOff.toFixed(1)}%`]);
  return (
    <div className="mb-10">
      <h2 className="text-sm font-semibold tracking-widest uppercase mb-3" style={{ color: "#5BA4C4" }}>
        {labName} Certificates on Watchtower
      </h2>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mb-4">
        {tiles.map(([label, value]) => (
          <div key={label} className="rounded-xl p-4" style={{ backgroundColor: "#F5F5F7" }}>
            <p className="text-2xl font-bold" style={{ color: "#1D1D1F" }}>{value}</p>
            <p className="text-xs mt-1" style={{ color: "#6E6E73" }}>{label}</p>
          </div>
        ))}
      </div>
      <p className="text-sm leading-relaxed mb-2" style={{ color: "#3A3A3C" }}>
        {stats.topPeptides.length > 0 && <>Most tested: {stats.topPeptides.map(([p, n]) => `${p} (${n})`).join(", ")}. </>}
        {stats.firstDate && stats.lastDate && <>Test dates {monthYear(stats.firstDate)} to {monthYear(stats.lastDate)}. </>}
        {stats.quantityMedianOff !== null && <>Dose gap is from the {stats.quantityCount} certificates that report measured amount against the label claim.</>}
      </p>
      <p className="text-xs leading-relaxed" style={{ color: "#6E6E73" }}>
        These are certificates vendors published and Watchtower collected, not a random sample. Vendors tend to publish passing
        results, so high numbers here describe what {labName}&apos;s reports look like, not proof that every product it tested was good.
      </p>
    </div>
  );
}

const fullDate = (d: string) => new Date(d).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });

// Questions people actually search for each lab (GSC: "is X legit", "X accredited",
// "X certificate lookup", "X reviews"), answered only from fields already on the page.
function labFaqs(lab: Lab, stats: CertStats | null, vendorCount: number): { q: string; a: string }[] {
  const faqs = [
    {
      q: `Is ${lab.name} legit?`,
      a: `Watchtower's rating: "${TRUST_TIER_LABEL[lab.trust_tier].label}". ${lab.bottom_line}`,
    },
    {
      q: `Is ${lab.name} ISO 17025 accredited?`,
      a: lab.accredited
        ? `Yes. ${lab.name} is accredited by ${lab.accreditation_body ?? "an accreditation body"}${lab.accreditation_cert ? `, certificate ${lab.accreditation_cert}` : ""}${lab.accreditation_expiration ? `, valid through ${fullDate(lab.accreditation_expiration)}` : ""}.`
        : `No. We found no ISO/IEC 17025 accreditation for ${lab.name}. Accreditation is an outside audit of a lab's methods and staff; without it, trust rests on the lab's track record and on checks like the ones on this page.`,
    },
    {
      q: `How do I verify a ${lab.name} certificate (COA)?`,
      a: lab.verification_portal_url
        ? `Enter the report's verification code or ID at ${lab.verification_portal_url}. ${lab.portal_verified ? "We tested that lookup ourselves and it works." : "We could not test that lookup ourselves this cycle."} Check that the result shows the same vendor, peptide, batch number and test date as the PDF you were given. A code that doesn't resolve, or resolves to a different product, means the document is not genuine.`
        : `${lab.name} has no public lookup that we know of. Ask the vendor for the original report and contact the lab directly with its report number.`,
    },
    {
      q: `Who runs ${lab.name}, and where is it based?`,
      a: [
        lab.legal_entity_name ? `Registered company: ${lab.legal_entity_name.replace(/\.$/, "")}.` : "We could not find a registered company behind it.",
        lab.registered_address ? `Registered address: ${lab.registered_address.replace(/\.$/, "")}.` : null,
        lab.claimed_location ? `Location it gives: ${lab.claimed_location.replace(/\.$/, "")}${lab.address_mismatch ? " (this does not match the registered address)" : ""}.` : null,
      ].filter(Boolean).join(" "),
    },
  ];
  if (stats) {
    faqs.push({
      q: `Which peptide vendors use ${lab.name}?`,
      a: `Watchtower has collected ${stats.count} ${lab.name} certificates from ${vendorCount} vendor${vendorCount === 1 ? "" : "s"} we track; they're listed above. The median purity reported was ${stats.purityMedian?.toFixed(2)}%.`,
    });
  }
  return faqs;
}

export default async function LabDetailPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const { data, error } = await supabase.from("labs").select("*").eq("slug", slug).maybeSingle();

  if (error) console.error("lab detail query error:", error.message);
  if (!data) notFound();

  const lab = data as Lab;
  const tier = TRUST_TIER_LABEL[lab.trust_tier];

  const [{ data: vendorTests }, { data: otherLabs }] = await Promise.all([
    supabase
      .from("lab_tests")
      .select("peptide_name, purity_result, test_date, difference_pct, vendors(name, slug)")
      .in("lab_name", labTestNames(lab.name)),
    // Cross-links to every other lab page: Google crawls the busy lab pages (Kovera)
    // often, and these links are how it finds newer ones (Accumark, Axiom were never seen).
    supabase.from("labs").select("slug, name").neq("slug", lab.slug).order("name"),
  ]);
  const tests = (vendorTests ?? []) as unknown as CertRow[];

  const vendorsUsingLab = Array.from(
    new Map(
      tests
        .map((t) => t.vendors)
        .filter((v): v is { name: string; slug: string } => !!v)
        .map((v) => [v.slug, v])
    ).values()
  );
  const stats = certStats(tests);
  const faqs = labFaqs(lab, stats, vendorsUsingLab.length);

  const labJsonLd = {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: lab.name,
    url: lab.website,
    description: lab.what_it_is,
  };
  const faqJsonLd = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: faqs.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })),
  };

  return (
    <div className="min-h-screen" style={{ backgroundColor: "#FFFFFF", color: "#1D1D1F" }}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(labJsonLd) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faqJsonLd).replace(/</g, "\\u003c") }} />
      <Nav />

      <div className="pt-20">
        <section className="px-6 py-16" style={{ backgroundColor: "#1D1D1F" }}>
          <div className="max-w-3xl mx-auto">
            <Link href="/labs" className="text-sm mb-4 inline-block" style={{ color: "#5BA4C4" }}>
              ← All labs
            </Link>
            <div className="flex items-center gap-3 mb-4">
              <h1 className="text-4xl font-bold" style={{ color: "#FFFFFF" }}>{lab.name}</h1>
              <span
                className="text-xs font-semibold px-2.5 py-1 rounded-full shrink-0"
                style={{ backgroundColor: tier.bg, color: tier.text }}
              >
                {tier.label}
              </span>
            </div>
            <a
              href={lab.website}
              target="_blank"
              rel="noopener noreferrer nofollow"
              className="text-sm"
              style={{ color: "rgba(255,255,255,0.6)" }}
            >
              {lab.website.replace(/^https?:\/\//, "")}
            </a>
          </div>
        </section>

        <section className="px-6 py-16" style={{ backgroundColor: "#FFFFFF" }}>
          <div className="max-w-3xl mx-auto">
            <div
              className="rounded-2xl p-6 mb-10"
              style={{ backgroundColor: tier.bg }}
            >
              <p className="text-base leading-relaxed font-medium" style={{ color: "#1D1D1F" }}>
                {lab.bottom_line}
              </p>
            </div>

            <Section heading="What It Is">{lab.what_it_is}</Section>
            <Section heading="Accreditation">{lab.accreditation_summary}</Section>

            {(lab.founded_mismatch || lab.address_mismatch) && (
              <div className="mb-8 rounded-xl p-5" style={{ backgroundColor: "#FEF3C7" }}>
                <h2 className="text-sm font-semibold tracking-widest uppercase mb-3" style={{ color: "#D97706" }}>
                  Discrepancies Found
                </h2>
                {lab.founded_mismatch && (
                  <p className="text-sm mb-2" style={{ color: "#1D1D1F" }}>
                    <strong>Age claim:</strong> markets as &quot;{lab.founded_claim}&quot;, but registered
                    {lab.founded_actual ? ` ${new Date(lab.founded_actual).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" })}` : " more recently than that"}.
                  </p>
                )}
                {lab.address_mismatch && (
                  <p className="text-sm" style={{ color: "#1D1D1F" }}>
                    <strong>Address:</strong> markets as &quot;{lab.claimed_location}&quot;, registered at {lab.registered_address}.
                  </p>
                )}
              </div>
            )}

            <Section heading="What We Verified">{lab.what_we_verified}</Section>
            <Section heading="What We Could Not Verify">{lab.what_we_could_not_verify}</Section>
            {lab.caveats && <Section heading="Caveats">{lab.caveats}</Section>}

            {lab.verification_portal_url && (
              <div className="mb-10 rounded-xl p-5" style={{ backgroundColor: "#F5F5F7" }}>
                <p className="text-sm" style={{ color: "#1D1D1F" }}>
                  <strong>Verify a COA from {lab.name} yourself:</strong>{" "}
                  <a
                    href={lab.verification_portal_url}
                    target="_blank"
                    rel="noopener noreferrer nofollow"
                    style={{ color: "#5BA4C4" }}
                  >
                    {lab.verification_portal_url.replace(/^https?:\/\//, "")}
                  </a>
                  {lab.portal_verified ? " — tested directly by Watchtower and confirmed working." : " — not personally tested this cycle."}
                </p>
              </div>
            )}

            {stats && <CertificateStats labName={lab.name} stats={stats} />}

            {vendorsUsingLab.length > 0 && (
              <div className="mb-10">
                <h2 className="text-sm font-semibold tracking-widest uppercase mb-3" style={{ color: "#5BA4C4" }}>
                  Vendors On Watchtower Using {lab.name}
                </h2>
                <div className="flex flex-wrap gap-2">
                  {vendorsUsingLab.map((v) => (
                    <Link
                      key={v.slug}
                      href={`/vendors/${v.slug}`}
                      className="text-sm px-3 py-1.5 rounded-full"
                      style={{ backgroundColor: "#F5F5F7", color: "#1D1D1F" }}
                    >
                      {v.name}
                    </Link>
                  ))}
                </div>
              </div>
            )}

            <div className="mb-10">
              <h2 className="text-sm font-semibold tracking-widest uppercase mb-4" style={{ color: "#5BA4C4" }}>
                Common Questions About {lab.name}
              </h2>
              <div className="space-y-5">
                {faqs.map((f) => (
                  <div key={f.q}>
                    <h3 className="text-base font-semibold mb-1" style={{ color: "#1D1D1F" }}>{f.q}</h3>
                    <p className="text-base leading-relaxed" style={{ color: "#3A3A3C" }}>{f.a}</p>
                  </div>
                ))}
              </div>
            </div>

            {(otherLabs ?? []).length > 0 && (
              <div className="mb-4">
                <h2 className="text-sm font-semibold tracking-widest uppercase mb-3" style={{ color: "#5BA4C4" }}>
                  Other Labs We&apos;ve Checked
                </h2>
                <div className="flex flex-wrap gap-2">
                  {(otherLabs ?? []).map((l) => (
                    <Link
                      key={l.slug}
                      href={`/labs/${l.slug}`}
                      className="text-sm px-3 py-1.5 rounded-full"
                      style={{ backgroundColor: "#F5F5F7", color: "#1D1D1F" }}
                    >
                      Is {l.name} legit?
                    </Link>
                  ))}
                </div>
              </div>
            )}

            <p className="text-xs mt-12" style={{ color: "#9A9AA0" }}>
              Last reviewed {new Date(lab.last_reviewed).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" })} by Watchtower Peptides.
            </p>
          </div>
        </section>
      </div>

      <Footer verseIndex={7} />
    </div>
  );
}
