export interface CoverProduct {
  id: string
  name: string
  priceCents: number
  productType: 'panel' | 'ala-carte'
  biomarkerIds: string[]
  /** Every raw marker name this product reports, including ones we don't track as canonical biomarkers. */
  rawMarkerNames: string[]
  /**
   * Products that can't share one order (e.g. Goodlabs' separate Quest / Labcorp /
   * BioReference / At-home catalogs — an order goes to one lab). A cart only ever
   * combines products with the same group; ungrouped products form one group.
   */
  group?: string
  /**
   * Add-ons: ids of the base products (a membership or any plan) one of which must be in
   * any cart containing this product. If none is, the cheapest is added.
   */
  requiresAnyOf?: string[]
}

export type SetCoverMode = 'targeted' | 'value'

export interface CoverSelection {
  product: CoverProduct
  newMarkersCovered: string[]
}

export interface SetCoverResult {
  selected: CoverSelection[]
  totalCents: number
  coveredBiomarkerIds: string[]
  missingBiomarkerIds: string[]
  /** Set by groupedSetCover when products carry groups: the one group this cart uses. */
  group?: string
}

/**
 * Greedy weighted set cover: repeatedly picks the best product until either
 * every target marker is covered or no remaining product covers any uncovered
 * marker. A product is only ever a candidate if it covers at least one
 * currently-uncovered target marker -- neither mode pulls in an unrelated
 * panel just because it looks cheap in isolation.
 *
 * Two cost metrics:
 *   - 'targeted' (default): price / newly-covered TARGET markers. Cheapest way
 *     to hit exactly the requested list; treats everything else a product
 *     includes as irrelevant.
 *   - 'value': price / newly-acquired RAW markers (target or not), tracked
 *     against a running set of every raw marker name already picked up by a
 *     previously-selected product. This credits a panel for its bonus markers
 *     the first time, but stops a second overlapping panel from getting undue
 *     credit for markers you'd already have -- without that dedup, two
 *     broad-but-redundant panels can each look individually cheap and both
 *     get selected, which is worse than either one alone.
 */
export function greedySetCover(
  targetBiomarkerIds: string[],
  products: CoverProduct[],
  mode: SetCoverMode = 'targeted',
  preselected: CoverProduct[] = []
): SetCoverResult {
  const remaining = new Set(targetBiomarkerIds)
  const acquiredRawNames = new Set<string>()
  const selected: CoverSelection[] = []
  let totalCents = 0
  // Products forced into the cart up front (e.g. a membership an add-on requires).
  for (const p of preselected) {
    selected.push({ product: p, newMarkersCovered: p.biomarkerIds.filter((id) => remaining.has(id)) })
    totalCents += p.priceCents
    for (const id of p.biomarkerIds) remaining.delete(id)
    for (const r of p.rawMarkerNames) acquiredRawNames.add(r)
  }
  const preselectedIds = new Set(preselected.map((p) => p.id))
  const candidates = products.filter((p) => !preselectedIds.has(p.id))

  while (remaining.size > 0) {
    let best: { product: CoverProduct; newMarkers: string[]; newRawCount: number; costPerMarker: number } | null = null

    for (const product of candidates) {
      const newMarkers = product.biomarkerIds.filter((id) => remaining.has(id))
      if (newMarkers.length === 0) continue
      const newRawCount =
        mode === 'value'
          ? Math.max(product.rawMarkerNames.filter((n) => !acquiredRawNames.has(n)).length, newMarkers.length)
          : newMarkers.length
      const costPerMarker = product.priceCents / newRawCount
      if (
        !best ||
        costPerMarker < best.costPerMarker ||
        (costPerMarker === best.costPerMarker && newMarkers.length > best.newMarkers.length)
      ) {
        best = { product, newMarkers, newRawCount, costPerMarker }
      }
    }

    if (!best) break // nothing left covers any remaining marker

    selected.push({ product: best.product, newMarkersCovered: best.newMarkers })
    totalCents += best.product.priceCents
    for (const id of best.newMarkers) remaining.delete(id)
    for (const n of best.product.rawMarkerNames) acquiredRawNames.add(n)
    candidates.splice(candidates.indexOf(best.product), 1)
  }

  // Greedy lock-in cleanup: the loop above only compares *marginal* cost-per-marker
  // at each step, so it can lock in choices that turn out to be a net loss once the
  // full picture is known. Two distinct ways that happens, each with a fixed-point
  // cleanup pass below:
  //
  //   1. A selected product is a pure subset of the OTHER selected products combined
  //      -- e.g. Vitals Vault's Max Plan is a confirmed superset of its Essential
  //      Plan, but Essential can still win the first iteration on raw $/marker and
  //      get locked in.
  //   2. A GROUP of selected products, each still individually contributing
  //      something the others don't, is nonetheless jointly dominated by a single
  //      UNSELECTED product that alone covers everything the group covers for less
  //      combined money -- e.g. three partial-overlap topic panels (Longevity /
  //      Thyroid / Heart) that greedy assembles piece by piece, when one broader
  //      panel (Ultimate) covers the same ground for less. Case 1's check can't see
  //      this: no single member of the group is redundant against just the OTHER
  //      selected members -- it takes a product nobody picked.
  //
  // Both checks additionally require raw-marker coverage (not just tracked
  // biomarker coverage) before removing/replacing anything in 'value' mode, since
  // that mode credits products for untracked bonus markers too -- a product can be
  // tracked-marker-redundant while still being the only source of raw markers
  // 'value' mode picked it for in the first place.
  const rawSubsetOf = (p: CoverProduct, coverage: Set<string>) =>
    mode !== 'value' || p.rawMarkerNames.every((n) => coverage.has(n))

  let changed = true
  while (changed) {
    changed = false

    for (let i = 0; i < selected.length && selected.length > 1; i++) {
      const others = selected.filter((_, j) => j !== i)
      const othersBiomarkers = new Set(others.flatMap((s) => s.product.biomarkerIds))
      const othersRaw = new Set(others.flatMap((s) => s.product.rawMarkerNames))
      if (
        selected[i].product.biomarkerIds.every((id) => othersBiomarkers.has(id)) &&
        rawSubsetOf(selected[i].product, othersRaw)
      ) {
        totalCents -= selected[i].product.priceCents
        selected.splice(i, 1)
        changed = true
        break
      }
    }
    if (changed) continue

    for (const candidate of products) {
      if (selected.some((s) => s.product.id === candidate.id)) continue
      const candidateBiomarkers = new Set(candidate.biomarkerIds)
      const candidateRaw = new Set(candidate.rawMarkerNames)
      const dominated = selected.filter(
        (s) =>
          s.product.biomarkerIds.every((id) => candidateBiomarkers.has(id)) &&
          rawSubsetOf(s.product, candidateRaw)
      )
      if (dominated.length === 0) continue
      const dominatedCost = dominated.reduce((sum, s) => sum + s.product.priceCents, 0)
      if (candidate.priceCents >= dominatedCost) continue

      for (const d of dominated) selected.splice(selected.indexOf(d), 1)
      totalCents = totalCents - dominatedCost + candidate.priceCents
      selected.push({ product: candidate, newMarkersCovered: [] })
      changed = true
      break
    }
  }

  // The per-product "newMarkersCovered" counts above are marginal contributions at
  // the time each product was picked, which go stale once cleanup removes an earlier
  // pick -- a product that showed a small marginal count because an now-removed
  // product had already claimed most targets needs to be credited with everything it
  // actually covers. Recompute in cart order so each target marker is attributed to
  // exactly one product, same "first pick gets it" convention as the greedy loop.
  const finalTargetsCovered = new Set<string>()
  for (const s of selected) {
    s.newMarkersCovered = s.product.biomarkerIds.filter(
      (id) => targetBiomarkerIds.includes(id) && !finalTargetsCovered.has(id)
    )
    for (const id of s.newMarkersCovered) finalTargetsCovered.add(id)
  }

  return {
    selected,
    totalCents,
    coveredBiomarkerIds: targetBiomarkerIds.filter((id) => !remaining.has(id)),
    missingBiomarkerIds: [...remaining],
  }
}

/**
 * Runs greedySetCover separately within each product group and returns the best
 * single-group cart: most target markers covered, then lowest total. With no groups
 * (every product ungrouped) this is exactly greedySetCover.
 */
export function groupedSetCover(
  targetBiomarkerIds: string[],
  products: CoverProduct[],
  mode: SetCoverMode = 'targeted'
): SetCoverResult {
  const groups = new Map<string | undefined, CoverProduct[]>()
  for (const p of products) {
    const list = groups.get(p.group) ?? []
    list.push(p)
    groups.set(p.group, list)
  }
  if (groups.size <= 1) return withRequirements(targetBiomarkerIds, products, mode)

  let best: SetCoverResult | null = null
  for (const [group, list] of groups) {
    const r = { ...withRequirements(targetBiomarkerIds, list, mode), group }
    if (
      !best ||
      r.coveredBiomarkerIds.length > best.coveredBiomarkerIds.length ||
      (r.coveredBiomarkerIds.length === best.coveredBiomarkerIds.length && r.totalCents < best.totalCents)
    ) best = r
  }
  return best!
}

/**
 * greedySetCover, but if the cart picks an add-on whose base product (membership or
 * plan, `requiresAnyOf`) isn't in it, re-solve with the cheapest base placed in the cart
 * first -- so the base's own markers count and the total is what you'd actually pay.
 */
function withRequirements(targetBiomarkerIds: string[], products: CoverProduct[], mode: SetCoverMode): SetCoverResult {
  const byId = new Map(products.map((p) => [p.id, p]))
  let forced: CoverProduct[] = []
  let r = greedySetCover(targetBiomarkerIds, products, mode)
  for (let i = 0; i < 3; i++) {
    const ids = new Set(r.selected.map((s) => s.product.id))
    const unmet = r.selected.find(
      (s) => s.product.requiresAnyOf?.length && !s.product.requiresAnyOf.some((id) => ids.has(id))
    )
    if (!unmet) break
    const cheapestBase = unmet.product.requiresAnyOf!
      .map((id) => byId.get(id))
      .filter((p): p is CoverProduct => !!p)
      .sort((a, b) => a.priceCents - b.priceCents)[0]
    if (!cheapestBase) break
    forced = [...forced, cheapestBase]
    r = greedySetCover(targetBiomarkerIds, products, mode, forced)
  }
  return r
}
