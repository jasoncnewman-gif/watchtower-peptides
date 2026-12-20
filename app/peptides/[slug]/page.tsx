import type { Metadata } from 'next'
import Link from 'next/link'
import Image from 'next/image'
import { notFound } from 'next/navigation'
import Nav from '@/components/Nav'
import Footer from '@/components/Footer'
import PeptideDetailTabs, { type PeptideDetailData, type VendorTabData, type BloodworkTabData } from '@/components/peptides/PeptideDetailTabs'
import { supabase, fetchAllRows } from '@/lib/supabase'
import { rankVendors } from '@/lib/vendor-ranking'
import { generateSlug, stripSizeSuffix, truncateDescription } from '@/lib/utils'

const CATEGORY_PHOTO: Record<string, string> = {
  healing:           '/images/category-healing.png',
  hormones:          '/images/category-hormones.png',
  metabolic:         '/images/category-metabolic.png',
  'brain-longevity': '/images/category-brain-longevity.png',
  immune:            '/images/category-immune.png',
  blend:             '/images/category-healing.png',
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>
}): Promise<Metadata> {
  const { slug } = await params
  const { data } = await supabase
    .from('peptides')
    .select('name, full_name, tagline, overview, description, category')
    .eq('slug', slug)
    .maybeSingle()

  if (!data || data.category === 'compound') return { title: 'Peptide Not Found' }

  const title = data.full_name ? `${data.name} (${data.full_name})` : data.name
  const desc = truncateDescription(data.tagline ?? data.overview ?? data.description ?? '')
    || `Research profile for ${data.name} — mechanisms, dosage, safety, clinical studies, and vendor price comparison.`
  const image = CATEGORY_PHOTO[data.category ?? ''] ?? '/images/slide-2.png'

  return {
    title,
    description: desc,
    alternates: { canonical: `/peptides/${slug}` },
    openGraph: { title, description: desc, images: [{ url: image }] },
    twitter: { card: 'summary_large_image', title, description: desc, images: [image] },
  }
}

const FDA_CONFIG: Record<string, { label: string; bg: string; text: string }> = {
  approved:        { label: 'FDA Approved',  bg: '#DCFCE7', text: '#16A34A' },
  'not-approved':  { label: 'Not Approved',  bg: '#FEF3C7', text: '#D97706' },
  'research-only': { label: 'Research Only', bg: '#DBEAFE', text: '#2563EB' },
}

export const revalidate = 3600;

export async function generateStaticParams() {
  const { data } = await supabase.from('peptides').select('slug').not('slug', 'is', null).neq('category', 'compound')
  return (data ?? []).map(p => ({ slug: p.slug as string }))
}

export default async function PeptideDetailPage({
  params,
}: {
  params: Promise<{ slug: string }>
}) {
  const { slug } = await params

  // Fetch peptide profile + vendor pricing data in parallel
  const [{ data: peptideRow }, { data: vpAll }, { data: articleRows }] = await Promise.all([
    supabase.from('peptides').select('*').eq('slug', slug).maybeSingle(),
    supabase
      .from('vendor_peptides')
      .select('vendor_id, peptide_name, size_mg, list_price, sale_price, in_stock')
      .not('list_price', 'is', null),
    supabase
      .from('research_articles')
      .select('slug, title, peptide')
      .eq('status', 'published')
      .not('peptide', 'is', null),
  ])

  // category "compound" (Testosterone) is only for the blood-test builders, not a peptide page
  if (!peptideRow || peptideRow.category === 'compound') notFound()

  // Related research articles: mirror the /research/[slug] cross-link match
  // (article.peptide is a substring of the peptide's name, case-insensitive)
  const relatedArticles = (articleRows ?? []).filter(a =>
    a.peptide && peptideRow.name.toLowerCase().includes(String(a.peptide).toLowerCase())
  )

  // Bloodwork tab: what to monitor for this peptide + who covers it best.
  // Reuses the same RPCs the /blood-tests Protocol Builder calls, scoped to this one peptide.
  const { data: bmData } = await supabase.rpc('get_protocol_biomarkers', { peptide_slugs: [slug] })
  const biomarkerRows = (bmData ?? []) as {
    biomarker_id: string
    name: string
    category: string
    monitoring_tier: 'safety' | 'efficacy' | 'advanced'
  }[]

  let bloodwork: BloodworkTabData = { biomarkers: [], topVendors: [] }
  if (biomarkerRows.length > 0) {
    const entryPanelSeen = new Set<string>()
    const [rankedVendors, { data: entryTiers }, panelProducts] = await Promise.all([
      // Ranked by each vendor's cheapest cart for these markers (lib/vendor-ranking.ts).
      rankVendors(biomarkerRows.map(b => b.biomarker_id)),
      supabase.from('vendor_tiers').select('vendor_id, price_cents').eq('is_entry_tier', true),
      fetchAllRows<{ vendor_id: string; price_cents: number }>((from, to) =>
        supabase.from('vendor_test_products').select('vendor_id, price_cents').eq('product_type', 'panel').order('price_cents').order('id').range(from, to)
      ),
    ])
    // Same preference as /blood-tests: cheapest current panel, then the (stale-prone) entry tier.
    const entryTierPriceByVendorId = new Map((entryTiers ?? []).map(t => [t.vendor_id, t.price_cents]))
    for (const p of panelProducts ?? []) {
      if (!entryPanelSeen.has(p.vendor_id)) { entryPanelSeen.add(p.vendor_id); entryTierPriceByVendorId.set(p.vendor_id, p.price_cents) }
    }
    bloodwork = {
      biomarkers: biomarkerRows.map(b => ({ name: b.name, category: b.category, monitoring_tier: b.monitoring_tier })),
      topVendors: rankedVendors.slice(0, 3).map(v => ({
        name: v.name,
        slug: v.slug,
        cartCostCents: v.cart_cost_cents,
        entryPriceCents: entryTierPriceByVendorId.get(v.vendor_id) ?? v.entry_price_cents,
        cliaCertified: v.clia_certified,
        coveragePct: v.coverage_pct,
      })),
    }
  }

  const isBlend = peptideRow.category === 'blend'

  // Match vendor_peptides: exact slug, size-stripped slug, or (for blends) prefix match
  const matchingRows = (vpAll ?? []).filter(r => {
    const vpSlug = generateSlug(r.peptide_name)
    if (vpSlug === slug) return true
    if (stripSizeSuffix(vpSlug) === slug) return true
    if (isBlend && vpSlug.startsWith(slug + '-')) return true
    return false
  })

  // Fetch vendor details for matched rows
  const vendorIds = [...new Set(matchingRows.map(r => r.vendor_id))]
  const { data: vendorsData } = vendorIds.length
    ? await supabase
        .from('vendors')
        .select('id, name, slug, website, overall_score, status')
        .eq('status', 'active')
        .in('id', vendorIds)
    : { data: [] }

  // Build vendor price rows; size -1 is a sentinel for rows with null size_mg
  const SIZE_UNKNOWN = -1
  type RawPriceEntry = { size: number; price: number; onSale: boolean; inStock: boolean; vialCount: number }

  function parseVialCount(name: string): number {
    const m = name.match(/\((\d+)\s+vials?\)/i)
    return m ? parseInt(m[1], 10) : 1
  }

  const pricesByVendor = new Map<string, Map<number, RawPriceEntry>>()
  for (const r of matchingRows) {
    if (!pricesByVendor.has(r.vendor_id)) pricesByVendor.set(r.vendor_id, new Map())
    const sizeMap = pricesByVendor.get(r.vendor_id)!
    const size = r.size_mg != null ? (r.size_mg as number) : SIZE_UNKNOWN
    const effective = r.sale_price ?? r.list_price!
    const vialCount = parseVialCount(r.peptide_name)
    const existing = sizeMap.get(size)
    if (!existing || effective < existing.price) {
      sizeMap.set(size, { size, price: effective, onSale: r.sale_price != null, inStock: r.in_stock, vialCount })
    }
  }

  const sizes = [...new Set(
    matchingRows.filter(r => r.size_mg != null).map(r => r.size_mg as number)
  )].sort((a, b) => a - b)

  const sortedVendors = [...(vendorsData ?? [])]
    .sort((a, b) => (b.overall_score ?? 0) - (a.overall_score ?? 0))
    .map(v => ({
      id: v.id,
      name: v.name,
      slug: v.slug ?? null,
      website: v.website ?? null,
      overall_score: v.overall_score ?? null,
      status: v.status,
      prices: [...(pricesByVendor.get(v.id)?.values() ?? [])],
    }))

  const vendorData: VendorTabData = { sizes, vendors: sortedVendors, sizeUnknown: SIZE_UNKNOWN }

  // Shape peptide data for the client component
  const peptide: PeptideDetailData = {
    name:                     peptideRow.name,
    full_name:                peptideRow.full_name ?? null,
    slug:                     peptideRow.slug,
    tagline:                  peptideRow.tagline ?? null,
    fda_status:               peptideRow.fda_status ?? null,
    research_status:          peptideRow.research_status ?? null,
    half_life:                peptideRow.half_life ?? null,
    molecular_weight:         peptideRow.molecular_weight ?? null,
    sequence:                 peptideRow.sequence ?? null,
    plain_english:            peptideRow.plain_english ?? null,
    overview:                 peptideRow.overview ?? null,
    description:              peptideRow.description ?? null,
    aliases:                  peptideRow.aliases ?? null,
    typical_dosage:           peptideRow.typical_dosage ?? null,
    reconstitution_instructions: peptideRow.reconstitution_instructions ?? null,
    mechanism:                (peptideRow.mechanism as PeptideDetailData['mechanism']) ?? null,
    research_applications:    (peptideRow.research_applications as PeptideDetailData['research_applications']) ?? null,
    dosage:                   (peptideRow.dosage as PeptideDetailData['dosage']) ?? null,
    safety_profile:           (peptideRow.safety_profile as PeptideDetailData['safety_profile']) ?? null,
    studies:                  (peptideRow.studies as PeptideDetailData['studies']) ?? null,
    blend_components:         (peptideRow.blend_components as PeptideDetailData['blend_components']) ?? null,
  }

  const fda = peptide.fda_status ? FDA_CONFIG[peptide.fda_status] : null
  const headerPhoto = CATEGORY_PHOTO[peptideRow.category ?? ''] ?? '/images/slide-2.png'

  return (
    <div className="min-h-screen" style={{ backgroundColor: '#FFFFFF', color: '#1D1D1F' }}>
      <Nav />

      <div className="pt-20">
        <div className="max-w-5xl mx-auto px-6 py-12">

          {/* Breadcrumb */}
          <div className="flex items-center gap-2 text-sm mb-6" style={{ color: '#6E6E73' }}>
            <Link href="/peptides" className="hover:text-black transition-colors">Peptide Library</Link>
            <span>›</span>
            <span style={{ color: '#1D1D1F' }}>{peptide.name}</span>
          </div>

          {/* Photo header */}
          <div className="rounded-2xl overflow-hidden mb-8 relative" style={{ minHeight: '220px' }}>
            <Image
              src={headerPhoto}
              alt={peptide.name}
              fill
              priority
              style={{ objectFit: 'cover', objectPosition: 'center 30%' }}
            />
            <div
              className="absolute inset-0"
              style={{ background: 'linear-gradient(to right, rgba(0,0,0,0.82) 0%, rgba(0,0,0,0.45) 60%, rgba(0,0,0,0.20) 100%)' }}
            />
            <div className="relative z-10 p-8 flex flex-col justify-center" style={{ minHeight: '220px' }}>
              <div className="flex items-start gap-3 flex-wrap mb-2">
                <h1 className="text-3xl font-bold" style={{ color: '#FFFFFF' }}>{peptide.name}</h1>
                {fda && (
                  <span className="text-xs font-semibold px-3 py-1 rounded-full" style={{ backgroundColor: fda.bg, color: fda.text }}>
                    {fda.label}
                  </span>
                )}
                {peptide.research_status && (
                  <span className="text-xs font-semibold px-3 py-1 rounded-full" style={{ backgroundColor: 'rgba(255,255,255,0.15)', color: 'rgba(255,255,255,0.85)', border: '1px solid rgba(255,255,255,0.25)' }}>
                    {peptide.research_status} Evidence
                  </span>
                )}
              </div>

              {peptide.full_name && (
                <p className="text-sm mb-2" style={{ color: 'rgba(255,255,255,0.65)' }}>{peptide.full_name}</p>
              )}

              {peptide.tagline && (
                <p className="text-sm leading-relaxed max-w-xl" style={{ color: 'rgba(255,255,255,0.72)' }}>{peptide.tagline}</p>
              )}
            </div>
          </div>

          {/* Tabs */}
          <PeptideDetailTabs peptide={peptide} vendorData={vendorData} bloodworkData={bloodwork} />

          {/* Cross-link to related research articles */}
          {relatedArticles.length > 0 && (
            <div
              className="mt-12 p-6 rounded-xl"
              style={{ backgroundColor: '#F5F5F7', border: '1px solid #E5E5E7' }}
            >
              <p className="text-sm font-semibold mb-3" style={{ color: '#1D1D1F' }}>
                Related research
              </p>
              <ul className="flex flex-col gap-2">
                {relatedArticles.map(a => (
                  <li key={a.slug}>
                    <Link
                      href={`/research/${a.slug}`}
                      className="text-sm font-medium transition-opacity hover:opacity-70"
                      style={{ color: '#186784' }}
                    >
                      {a.title} →
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <Link
            href="/peptides"
            className="inline-flex items-center gap-2 text-sm font-medium mt-12 transition-opacity hover:opacity-70"
            style={{ color: '#1D1D1F' }}
          >
            ← Back to Peptide Library
          </Link>
        </div>
      </div>

      <Footer verseIndex={2} />
    </div>
  )
}
