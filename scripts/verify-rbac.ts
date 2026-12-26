import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { canShowStaffControlsOnQr, resolveQrAccessPolicy } from "../src/lib/qr-access";
import {
  canApprovePricesForMember,
  canManageTargetRole,
  getDefaultHomeRoute,
  hasPermission,
  normalizeStaffRole,
  stripCostFields,
  stripPublicForbiddenFields,
} from "../src/lib/rbac/permissions";
import { canAccessRoute } from "../src/lib/permissions";
import { extractApiError } from "../src/lib/api/client";
import { applyBulkPriceMath } from "../src/lib/pricing/bulk-math";
import { normalizeIndianPhone, STARTER_DEPARTMENTS } from "../src/lib/departments/constants";

console.log("=== RBAC Verification Suite ===");

// 1. Default home routes
assert.equal(getDefaultHomeRoute("owner"), "/admin");
assert.equal(getDefaultHomeRoute("admin"), "/admin");
assert.equal(getDefaultHomeRoute("billing_manager"), "/billing");
assert.equal(getDefaultHomeRoute("salesperson"), "/sales");
console.log("PASS: Default home routes");

// 2. Legacy normalization
assert.equal(normalizeStaffRole("cashier"), "billing_manager");
assert.equal(normalizeStaffRole("billing_manager"), "billing_manager");
assert.equal(normalizeStaffRole("owner"), "owner");
assert.equal(normalizeStaffRole("invalid_role"), null);
console.log("PASS: Role normalization");

// 3. Salesperson strict denials (billing, unclip, cost, graph, PDF, KPIs, edit published price)
assert.equal(hasPermission("salesperson", "inventory:intake"), true);
assert.equal(hasPermission("salesperson", "inventory:edit_shelf"), true);
assert.equal(hasPermission("salesperson", "inventory:move_group"), true);
assert.equal(hasPermission("salesperson", "inventory:replace_tag"), true);
assert.equal(hasPermission("salesperson", "billing:checkout"), false);
assert.equal(hasPermission("salesperson", "billing:unclip_tag"), false);
assert.equal(hasPermission("salesperson", "pricing:view_cost"), false);
assert.equal(hasPermission("salesperson", "pricing:edit_sale"), false);
assert.equal(hasPermission("salesperson", "inventory:graph_view"), false);
assert.equal(hasPermission("salesperson", "inventory:print_qr_pdf"), false);
assert.equal(hasPermission("salesperson", "reports:branch_kpi"), false);
assert.equal(canAccessRoute("salesperson", "/billing"), false);
assert.equal(canAccessRoute("salesperson", "/admin"), false);
assert.equal(canAccessRoute("salesperson", "/intake"), true);
console.log("PASS: Salesperson permissions & route denials");

// 4. Billing Manager strict boundaries
assert.equal(hasPermission("billing_manager", "billing:checkout"), true);
assert.equal(hasPermission("billing_manager", "billing:unclip_tag"), true);
assert.equal(hasPermission("billing_manager", "billing:returns"), true);
assert.equal(hasPermission("billing_manager", "reports:shift_close"), true);
assert.equal(hasPermission("billing_manager", "inventory:reprint_tag"), true);
assert.equal(hasPermission("billing_manager", "inventory:replace_tag"), true);
assert.equal(hasPermission("billing_manager", "pricing:edit_sale"), false);
assert.equal(hasPermission("billing_manager", "pricing:view_cost"), false);
assert.equal(hasPermission("billing_manager", "billing:void_invoice"), false);
assert.equal(hasPermission("billing_manager", "billing:discount_override"), false);
assert.equal(hasPermission("billing_manager", "inventory:graph_view"), false);
assert.equal(hasPermission("billing_manager", "inventory:print_qr_pdf"), false);
assert.equal(canAccessRoute("billing_manager", "/billing"), true);
assert.equal(canAccessRoute("billing_manager", "/admin/groups"), false);
assert.equal(canAccessRoute("billing_manager", "/admin/qr-pool"), false);
assert.equal(canAccessRoute("billing_manager", "/intake"), false);
console.log("PASS: Billing Manager permissions & route denials");

// 5. Admin Toggle A (no cost/margin by default, no cross-branch, no admin/owner mgmt)
assert.equal(hasPermission("admin", "staff:manage_branch"), true);
assert.equal(hasPermission("admin", "staff:manage_admins"), false);
assert.equal(hasPermission("admin", "branch:switch_all"), false);
assert.equal(hasPermission("admin", "pricing:view_cost"), false);
assert.equal(hasPermission("admin", "reports:margin_profit"), false);
assert.equal(hasPermission("admin", "billing:void_invoice"), true);
assert.equal(canManageTargetRole("admin", "owner"), false);
assert.equal(canManageTargetRole("admin", "admin"), false);
assert.equal(canManageTargetRole("admin", "billing_manager"), true);
assert.equal(canManageTargetRole("admin", "salesperson"), true);
console.log("PASS: Admin boundaries & privilege-escalation protection");

// 6. Owner has all permissions
assert.equal(hasPermission("owner", "branch:switch_all"), true);
assert.equal(hasPermission("owner", "staff:manage_admins"), true);
assert.equal(hasPermission("owner", "pricing:view_cost"), true);
assert.equal(hasPermission("owner", "reports:margin_profit"), true);
assert.equal(canManageTargetRole("owner", "admin"), true);
assert.equal(canManageTargetRole("owner", "owner"), true);
console.log("PASS: Owner full permissions");

// 7. DTO field stripping
const samplePayload = {
  id: "v-1",
  retail_price: 2500,
  cost_price: 1100,
  supplier_name: "Jaipur Looms",
  margin_pct: 56,
  profit: 1400,
  shelf_note: "Rack B2",
  nested: [{ cost_price: 900, retail_price: 1800, shelf_note: "Top Shelf" }],
};

const forOwner = stripCostFields(samplePayload, "owner") as Record<string, unknown>;
assert.equal(forOwner.cost_price, 1100);
assert.equal(forOwner.profit, 1400);

const forBilling = stripCostFields(samplePayload, "billing_manager") as Record<string, unknown>;
assert.equal("cost_price" in forBilling, false);
assert.equal("supplier_name" in forBilling, false);
assert.equal("margin_pct" in forBilling, false);
assert.equal("profit" in forBilling, false);
assert.equal(forBilling.retail_price, 2500);
assert.equal("cost_price" in ((forBilling.nested as Array<Record<string, unknown>>)[0]), false);

const forAdmin = stripCostFields(samplePayload, "admin") as Record<string, unknown>;
assert.equal("cost_price" in forAdmin, false);

const forPublic = stripPublicForbiddenFields(samplePayload) as Record<string, unknown>;
assert.equal("cost_price" in forPublic, false);
assert.equal("shelf_note" in forPublic, false);
assert.equal("staff_pin_hash" in forPublic, false);
assert.equal("shelf_note" in ((forPublic.nested as Array<Record<string, unknown>>)[0]), false);
console.log("PASS: Role-aware & public DTO field stripping");

// 8. Fail-closed canAccessRoute & explicit admin/super-admin/change-password coverage
assert.equal(canAccessRoute("owner", "/some-unlisted-route"), false);
assert.equal(canAccessRoute("billing_manager", "/admin/approvals"), false);
assert.equal(canAccessRoute("billing_manager", "/admin/coupons"), false);
assert.equal(canAccessRoute("billing_manager", "/admin/graph"), false);
assert.equal(canAccessRoute("billing_manager", "/admin/inventory"), false);
assert.equal(canAccessRoute("billing_manager", "/admin/qr-studio"), false);
assert.equal(canAccessRoute("billing_manager", "/admin/finance"), true);
assert.equal(canAccessRoute("salesperson", "/admin/approvals"), false);
assert.equal(canAccessRoute("salesperson", "/admin/settings"), false);
assert.equal(canAccessRoute("salesperson", "/admin/finance"), false);
assert.equal(canAccessRoute("salesperson", "/change-password"), true);
assert.equal(canAccessRoute("owner", "/admin/approvals"), true);
assert.equal(canAccessRoute("owner", "/admin/coupons"), true);
assert.equal(canAccessRoute("owner", "/admin/graph"), true);
assert.equal(canAccessRoute("owner", "/admin/inventory"), true);
assert.equal(canAccessRoute("owner", "/admin/qr-studio"), true);
assert.equal(canAccessRoute("owner", "/admin/finance"), true);
assert.equal(canAccessRoute("owner", "/super-admin"), false);
assert.equal(canAccessRoute("admin", "/super-admin/tenants"), false);
assert.equal(canAccessRoute("billing_manager", "/super-admin"), false);
assert.equal(canAccessRoute("salesperson", "/super-admin"), false);
console.log("PASS: canAccessRoute fail-closed & full route matrix");

// 9. Structured { error: { code, message } } extraction
const nested = extractApiError(
  { error: { code: "OWNER_ONLY_SETTING", message: "Only the Shop Owner can change this." } },
  "Fallback"
);
assert.equal(nested.message, "Only the Shop Owner can change this.");
assert.equal(nested.code, "OWNER_ONLY_SETTING");
const plain = extractApiError({ error: "Checkout failed" }, "Fallback");
assert.equal(plain.message, "Checkout failed");
const fallback = extractApiError({ error: {} }, "Fallback message");
assert.equal(fallback.message, "Fallback message");
assert.equal(fallback.message.includes("[object Object]"), false);
console.log("PASS: Structured API error extraction");

// 10. Selling-price visibility & can_approve_prices enforcement
assert.equal(forPublic.retail_price, 2500);
assert.equal("cost_price" in forPublic, false);
assert.equal(canApprovePricesForMember("owner", false), true);
assert.equal(canApprovePricesForMember("owner", null), true);
assert.equal(canApprovePricesForMember("admin", true), true);
assert.equal(canApprovePricesForMember("admin", null), true);
assert.equal(canApprovePricesForMember("admin", false), false);
assert.equal(canApprovePricesForMember("salesperson", true), false);
assert.equal(canApprovePricesForMember("billing_manager", true), false);
console.log("PASS: Public selling_price visible (no cost_price) & can_approve_prices enforcement");

// 11. Vault route access (Owner & Admin only)
assert.equal(canAccessRoute("owner", "/admin/vault"), true);
assert.equal(canAccessRoute("admin", "/admin/vault"), true);
assert.equal(canAccessRoute("salesperson", "/admin/vault"), false);
assert.equal(canAccessRoute("billing_manager", "/admin/vault"), false);
console.log("PASS: Vault route access (owner/admin only)");

// 12. Bulk price math helper assertions
assert.equal(applyBulkPriceMath(1000, { operator: "+", operand: 250, rounding: "nearest_1" }).value, 1250);
assert.equal(applyBulkPriceMath(1000, { operator: "-", operand: 150, rounding: "nearest_1" }).value, 850);
assert.equal(applyBulkPriceMath(1000, { operator: "*", operand: 1.155, rounding: "ceil_10" }).value, 1160);
assert.equal(applyBulkPriceMath(1000, { operator: "*", operand: 1.12, rounding: "ceil_50" }).value, 1150);
assert.equal(applyBulkPriceMath(100, { operator: "/", operand: 3, rounding: "exact_2" }).value, 33.33);
assert.equal(applyBulkPriceMath(1000, { operator: "/", operand: 0, rounding: "nearest_1" }).ok, false);
assert.equal(applyBulkPriceMath(100, { operator: "-", operand: 100, rounding: "nearest_1" }).ok, false);
assert.equal(applyBulkPriceMath(100, { operator: "-", operand: 250, rounding: "nearest_1" }).ok, false);
console.log("PASS: Bulk price math (+, -, *, /, div-by-zero, negative, rounding)");

// 13. Departments constants & phone normalization
assert.equal(STARTER_DEPARTMENTS.length >= 6, true);
assert.equal(normalizeIndianPhone("+91 98400 12345"), "9840012345");
assert.equal(normalizeIndianPhone("12345"), null);
assert.equal(normalizeIndianPhone(""), null);
console.log("PASS: Departments starter list & Indian phone normalization");

// 14. Cross-Tenant QR Visibility & Isolation Matrix
assert.equal(canShowStaffControlsOnQr(null, "SHOP1"), false, "Unauthenticated viewer must NOT see staff controls");
assert.equal(canShowStaffControlsOnQr({ shopCode: "SHOP2", role: "salesperson" }, "SHOP1"), false, "Shop 2 sales must NOT see Shop 1 staff controls");
assert.equal(canShowStaffControlsOnQr({ shopCode: "SHOP2", role: "admin" }, "SHOP1"), false, "Shop 2 admin must NOT see Shop 1 staff controls");
assert.equal(canShowStaffControlsOnQr({ shopCode: "SHOP2", role: "owner" }, "SHOP1"), false, "Shop 2 owner must NOT see Shop 1 staff controls");
assert.equal(canShowStaffControlsOnQr({ shopCode: "SHOP1", role: "salesperson" }, "SHOP1"), true, "Shop 1 sales sees staff controls");
assert.equal(canShowStaffControlsOnQr({ shopCode: "shop1", role: "owner" }, "SHOP1"), true, "Shop 1 owner sees staff controls (case-insensitive)");
for (const rel of [
  "src/app/api/qr/lookup/route.ts",
  "src/app/api/billing/scan/route.ts",
  "src/app/api/intake/qr-lookup/route.ts",
]) {
  const txt = fs.readFileSync(path.join(process.cwd(), rel), "utf8");
  assert.ok(txt.includes('.eq("shop_id",'), `${rel} must strictly filter by shop_id`);
}
console.log("PASS: Cross-tenant QR visibility & internal scanner shop_id isolation");

// 15. Owner-Controlled 3-Mode QR Privacy & Price Visibility Matrix
{
  const s1Sales = { shopId: "s1", shopCode: "SHOP1", role: "salesperson", isActive: true };
  const s1Owner = { shopId: "s1", shopCode: "SHOP1", role: "owner", isActive: true };
  const s2Sales = { shopId: "s2", shopCode: "SHOP2", role: "salesperson", isActive: true };
  const s2Admin = { shopId: "s2", shopCode: "SHOP2", role: "admin", isActive: true };
  const s2Owner = { shopId: "s2", shopCode: "SHOP2", role: "owner", isActive: true };

  // Mode 1: public + show_price: true
  for (const outsider of [null, s2Sales, s2Admin, s2Owner]) {
    const p = resolveQrAccessPolicy({ qrVisibilityMode: "public", qrPublicShowPrice: true, viewer: outsider, qrShopId: "s1", qrShopCode: "SHOP1" });
    assert.equal(p.canViewGarment, true);
    assert.equal(p.canViewSellingPrice, true);
    assert.equal(p.canViewCostPrice, false);
    assert.equal(p.canShowStaffControls, false);
  }
  // Mode 2: public + show_price: false
  for (const outsider of [null, s2Sales, s2Admin, s2Owner]) {
    const p = resolveQrAccessPolicy({ qrVisibilityMode: "public", qrPublicShowPrice: false, viewer: outsider, qrShopId: "s1", qrShopCode: "SHOP1" });
    assert.equal(p.canViewGarment, true);
    assert.equal(p.canViewSellingPrice, false, "Outsider must NOT see price when qr_public_show_price=false");
    assert.equal(p.canViewCostPrice, false);
    assert.equal(p.canShowStaffControls, false);
  }
  const m2Staff = resolveQrAccessPolicy({ qrVisibilityMode: "public", qrPublicShowPrice: false, viewer: s1Sales, qrShopId: "s1", qrShopCode: "SHOP1" });
  assert.equal(m2Staff.canViewSellingPrice, true, "Shop 1 staff must still see selling price");
  assert.equal(m2Staff.canViewCostPrice, false);
  const m2Owner = resolveQrAccessPolicy({ qrVisibilityMode: "public", qrPublicShowPrice: false, viewer: s1Owner, qrShopId: "s1", qrShopCode: "SHOP1" });
  assert.equal(m2Owner.canViewSellingPrice, true);
  assert.equal(m2Owner.canViewCostPrice, true);

  // Mode 3: staff_only
  for (const outsider of [null, s2Sales, s2Admin, s2Owner]) {
    const p = resolveQrAccessPolicy({ qrVisibilityMode: "staff_only", qrPublicShowPrice: true, viewer: outsider, qrShopId: "s1", qrShopCode: "SHOP1" });
    assert.equal(p.canViewGarment, false, "Outsider must NOT view garment in staff_only mode");
    assert.equal(p.canViewSellingPrice, false);
    assert.equal(p.canViewCostPrice, false);
    assert.equal(p.canShowStaffControls, false);
  }
  const m3Staff = resolveQrAccessPolicy({ qrVisibilityMode: "staff_only", qrPublicShowPrice: false, viewer: s1Sales, qrShopId: "s1", qrShopCode: "SHOP1" });
  assert.equal(m3Staff.canViewGarment, true);
  assert.equal(m3Staff.canViewSellingPrice, true);
  assert.equal(m3Staff.canViewCostPrice, false);
  assert.equal(m3Staff.canShowStaffControls, true);
  const m3Owner = resolveQrAccessPolicy({ qrVisibilityMode: "staff_only", qrPublicShowPrice: false, viewer: s1Owner, qrShopId: "s1", qrShopCode: "SHOP1" });
  assert.equal(m3Owner.canViewGarment, true);
  assert.equal(m3Owner.canViewSellingPrice, true);
  assert.equal(m3Owner.canViewCostPrice, true);
  assert.equal(m3Owner.canShowStaffControls, true);
}
console.log("PASS: 3-mode QR privacy & price-hiding matrix (public, hide price, staff_only)");

// 16. Swarm Phase 2 Regressions: /admin/subscription Owner-only + /intake billing/config gating
assert.equal(canAccessRoute("owner", "/admin/subscription"), true, "Owner must access /admin/subscription");
assert.equal(canAccessRoute("admin", "/admin/subscription"), false, "Admin must NOT access /admin/subscription");
assert.equal(canAccessRoute("salesperson", "/admin/subscription"), false, "Salesperson must NOT access /admin/subscription");
assert.equal(canAccessRoute("billing_manager", "/admin/subscription"), false, "Cashier must NOT access /admin/subscription");
const rapidPairSrc = fs.readFileSync(path.join(process.cwd(), "src/components/intake/RapidPairWorkflow.tsx"), "utf8");
assert.ok(
  rapidPairSrc.includes('hasPermission(staffRole, "billing:checkout")'),
  "RapidPairWorkflow must gate /api/billing/config behind billing:checkout permission"
);
console.log("PASS: /admin/subscription Owner-only route & /intake billing/config gating");

console.log("=== ALL RBAC VERIFICATION CHECKS PASSED ===");
