import type { CoverProduct } from "@/lib/set-cover";

// One vendor's vendor_test_products rows -> Cart Builder products. Shared by the vendor page's
// Cart Builder and the cross-vendor ranking (lib/vendor-ranking.ts) so both price the same cart.
//
// Product-name conventions:
// - " — Quest|Labcorp|BioReference|At-home" (Goodlabs): lab network. An order goes to one lab,
//   so a cart only combines products from the same one (`group`).
// - " (add-on)" (Superpower marketplace tests, Vitals Vault add-ons): can only be bought on
//   top of one of the vendor's base panels (membership / plan) -- `requiresAnyOf`.
// - " (add-on for <Panel>)" (SiPhox upgrades): tied to that one panel, since the same upgrade
//   is priced differently per panel.
// Biomarker ids are deduped per product: several raw names can map to one biomarker (all CBC
// components -> "CBC with Differential"). Optional keys are only set when present, to keep
// the payload small on big catalogs.

export type ProductRow = {
  id: string;
  name: string;
  product_type: string;
  price_cents: number;
  vendor_test_product_markers: { raw_marker_name?: string; biomarker_id: string | null }[];
};

const isAddOn = (name: string) => / \(add-on( for .+)?\)$/.test(name);

export function toCoverProducts(rows: ProductRow[]): CoverProduct[] {
  const baseIds = rows.filter((p) => !isAddOn(p.name) && p.product_type === "panel").map((p) => p.id);
  const requiredBase = (name: string): string[] | undefined => {
    const forPanel = name.match(/ \(add-on for (.+)\)$/)?.[1];
    if (forPanel) return rows.filter((p) => p.name === forPanel).map((p) => p.id);
    return isAddOn(name) ? baseIds : undefined;
  };
  return rows.map((p) => {
    const markers = p.vendor_test_product_markers ?? [];
    const group = p.name.match(/ — (Quest|Labcorp|BioReference|At-home)$/)?.[1];
    const requiresAnyOf = requiredBase(p.name);
    return {
      id: p.id,
      name: p.name,
      priceCents: p.price_cents,
      productType: p.product_type as "panel" | "ala-carte",
      biomarkerIds: [...new Set(markers.map((m) => m.biomarker_id).filter((id): id is string => id !== null))],
      rawMarkerNames: markers.flatMap((m) => (m.raw_marker_name === undefined ? [] : [m.raw_marker_name])),
      ...(group && { group }),
      ...(requiresAnyOf && { requiresAnyOf }),
    };
  });
}
