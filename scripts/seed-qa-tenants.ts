/**
 * Deterministic, idempotent multi-tenant QA data seeder.
 * SAFETY: Aborts immediately unless ALLOW_QA_SEED=true.
 * Tags shops as shop_code QA01..QA10 (matching ^[A-Z0-9]{3,5}$) with name prefix "QA-SHOP-01".."QA-SHOP-10"
 * and uses @qa.varnam.local auth emails. Writes credentials to tmp/qa-seed-manifest.json (gitignored).
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { generateShortToken } from "../src/lib/qr-tokens";

if (process.env.ALLOW_QA_SEED !== "true") {
  console.error("ABORT: Set ALLOW_QA_SEED=true to run scripts/seed-qa-tenants.ts");
  process.exit(1);
}

function loadEnvLocal() {
  const envPath = path.join(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
    if (!process.env[key]) process.env[key] = val;
  }
}

loadEnvLocal();

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!SUPABASE_URL || !SERVICE_KEY) {
  console.error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env.local");
  process.exit(1);
}

const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const QA_PASSWORD = process.env.QA_DEFAULT_PASSWORD || "VarnamQA!2026";

type ShopSubState = "active" | "trial" | "grace_period" | "expired" | "locked";

interface ShopSpec {
  index: number;
  shopCode: string;
  markerName: string;
  state: ShopSubState;
  planCode: "starter" | "growth" | "enterprise";
  groupCount: number;
  twoBranches: boolean;
}

const SHOP_SPECS: ShopSpec[] = [
  { index: 1, shopCode: "QA01", markerName: "QA-SHOP-01 Silk Atelier", state: "active", planCode: "growth", groupCount: 25, twoBranches: true },
  { index: 2, shopCode: "QA02", markerName: "QA-SHOP-02 Kanchi House", state: "active", planCode: "growth", groupCount: 28, twoBranches: true },
  { index: 3, shopCode: "QA03", markerName: "QA-SHOP-03 Banarasi Looms", state: "active", planCode: "starter", groupCount: 30, twoBranches: true },
  { index: 4, shopCode: "QA04", markerName: "QA-SHOP-04 Bridal Heritage", state: "active", planCode: "enterprise", groupCount: 32, twoBranches: true },
  { index: 5, shopCode: "QA05", markerName: "QA-SHOP-05 Handloom Co", state: "active", planCode: "starter", groupCount: 34, twoBranches: false },
  { index: 6, shopCode: "QA06", markerName: "QA-SHOP-06 Festive Studio", state: "active", planCode: "growth", groupCount: 36, twoBranches: false },
  { index: 7, shopCode: "QA07", markerName: "QA-SHOP-07 Near Quota Trial", state: "trial", planCode: "starter", groupCount: 38, twoBranches: false },
  { index: 8, shopCode: "QA08", markerName: "QA-SHOP-08 Grace Period", state: "grace_period", planCode: "growth", groupCount: 40, twoBranches: false },
  { index: 9, shopCode: "QA09", markerName: "QA-SHOP-09 Expired Sub", state: "expired", planCode: "starter", groupCount: 42, twoBranches: false },
  { index: 10, shopCode: "QA10", markerName: "QA-SHOP-10 Locked Tenant", state: "locked", planCode: "starter", groupCount: 45, twoBranches: false },
];

const FABRICS = ["Kanchipuram Silk", "Banarasi Organza", "Chanderi Cotton", "Tussar Silk", "Kalamkari Linen"];
const COLORS = ["Crimson Zari", "Royal Indigo", "Peacock Emerald", "Antique Gold", "Ivory Rose"];
const SHELVES = ["Bridal Rack A1", "Silk Shelf B2", "Festive Wall C1", "Godown Box 4"];

async function ensureUser(email: string, fullName: string, mustChangePassword: boolean): Promise<string> {
  const { data: created, error } = await admin.auth.admin.createUser({
    email,
    password: QA_PASSWORD,
    email_confirm: true,
    user_metadata: { full_name: fullName },
    app_metadata: { must_change_password: mustChangePassword },
  });
  if (!error && created?.user) return created.user.id;

  // Idempotent lookup across pages if already exists
  for (let page = 1; page <= 10; page++) {
    const { data: list } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    const found = list?.users?.find((u) => u.email?.toLowerCase() === email.toLowerCase());
    if (found) {
      await admin.auth.admin.updateUserById(found.id, {
        password: QA_PASSWORD,
        user_metadata: { full_name: fullName },
        app_metadata: { must_change_password: mustChangePassword },
      });
      return found.id;
    }
    if (!list?.users || list.users.length < 200) break;
  }
  throw new Error(`Failed to create/locate QA user ${email}: ${error?.message}`);
}

async function tableExists(tableName: string): Promise<boolean> {
  const { error } = await admin.from(tableName).select("id").limit(1);
  return !error || !/does not exist|schema cache/i.test(error.message);
}

interface ManifestShop {
  shopCode: string;
  shopId: string;
  name: string;
  state: ShopSubState;
  branchAId: string;
  branchBId: string;
  users: Record<string, { userId: string; memberId: string; email: string; password: string; role: string; branchId: string }>;
  sampleIds: {
    approvedItemId?: string;
    approvedVariantId?: string;
    approvedGroupId?: string;
    approvedShortToken?: string;
    pendingItemId?: string;
    pendingVariantId?: string;
    pendingShortToken?: string;
    rejectedShortToken?: string;
    activeCouponCode?: string;
    expiredCouponCode?: string;
    sampleInvoiceId?: string;
    sampleReceiptToken?: string;
    vaultSharedFolderId?: string;
    vaultOwnerOnlyFolderId?: string;
    vaultOwnerOnlyFileId?: string;
    departmentId?: string;
    sampleReceiptPublicToken?: string;
  };
}

async function seed() {
  console.log("=== Varnam Multi-Tenant QA Seeder (ALLOW_QA_SEED=true) ===");
  const hasVault = await tableExists("vault_folders");
  const hasDepartments = await tableExists("shop_departments");
  console.log(`Optional tables detected -> vault_folders: ${hasVault}, shop_departments: ${hasDepartments}`);

  const manifestShops: ManifestShop[] = [];

  for (const spec of SHOP_SPECS) {
    const pad = String(spec.index).padStart(2, "0");
    console.log(`\nSeeding ${spec.shopCode} (${spec.markerName}) [${spec.state}]...`);

    const now = Date.now();
    const dayMs = 86400_000;
    const accountStatus =
      spec.state === "locked"
        ? "frozen"
        : spec.state === "expired"
        ? "expired"
        : spec.state === "grace_period"
        ? "grace_period"
        : "active";
    const planExpiresAt =
      spec.state === "expired"
        ? new Date(now - 20 * dayMs).toISOString()
        : spec.state === "grace_period"
        ? new Date(now - 2 * dayMs).toISOString()
        : new Date(now + 30 * dayMs).toISOString();
    const graceUntil =
      spec.state === "grace_period"
        ? new Date(now + 5 * dayMs).toISOString()
        : spec.state === "expired"
        ? new Date(now - 10 * dayMs).toISOString()
        : null;

    // 1. Upsert Shop
    const { data: existingShop } = await admin
      .from("shops")
      .select("id")
      .eq("shop_code", spec.shopCode)
      .maybeSingle();

    let shopId: string;
    if (existingShop?.id) {
      shopId = existingShop.id as string;
      await admin
        .from("shops")
        .update({
          name: spec.markerName,
          account_status: accountStatus,
          plan_expires_at: planExpiresAt,
          grace_until: graceUntil,
          max_discount_pct: 10,
          show_public_prices: true,
        })
        .eq("id", shopId);
    } else {
      const { data: inserted, error: sErr } = await admin
        .from("shops")
        .insert({
          shop_code: spec.shopCode,
          name: spec.markerName,
          phone: `98400${pad}001`,
          address: `QA Street ${spec.index}, Chennai`,
          billing_mode: "simple_receipt",
          is_tax_inclusive: true,
          show_public_prices: true,
          max_discount_pct: 10,
          account_status: accountStatus,
          plan_expires_at: planExpiresAt,
          grace_until: graceUntil,
          is_suspended: spec.state === "locked",
        })
        .select("id")
        .single();
      if (sErr || !inserted) throw new Error(`Shop insert failed for ${spec.shopCode}: ${sErr?.message}`);
      shopId = inserted.id as string;
    }

    // 2. Upsert Subscription
    const subStatus = spec.state === "grace_period" ? "active" : spec.state;
    await admin
      .from("shop_subscriptions")
      .upsert(
        {
          shop_id: shopId,
          plan_code: spec.planCode,
          status: subStatus,
          starts_at: new Date(now - 30 * dayMs).toISOString(),
          expires_at: planExpiresAt,
          grace_days: 7,
          lock_reason: spec.state === "locked" ? "QA locked tenant fixture" : null,
        },
        { onConflict: "shop_id" }
      );

    const branchAId = shopId;
    const h = crypto.createHash("sha256").update(`qa-branch-b-${spec.shopCode}`).digest("hex");
    const branchBId = spec.twoBranches
      ? `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`
      : shopId;

    // 3. Create 8 App-Login Staff Accounts
    const userDefs = [
      { key: "owner1", email: `owner-1@shop${pad}.qa.varnam.local`, name: `QA Owner 1 (${spec.shopCode})`, role: "owner", branchId: branchAId, mustChangePw: false, canBills: true, canPrices: true, canPerms: true, code: `${spec.shopCode}-OW-01` },
      { key: "owner2", email: `owner-2@shop${pad}.qa.varnam.local`, name: `QA Owner 2 (${spec.shopCode})`, role: "owner", branchId: branchAId, mustChangePw: false, canBills: true, canPrices: true, canPerms: true, code: `${spec.shopCode}-OW-02` },
      { key: "adminFull", email: `admin-full@shop${pad}.qa.varnam.local`, name: `QA Admin Full (${spec.shopCode})`, role: "admin", branchId: branchAId, mustChangePw: false, canBills: true, canPrices: true, canPerms: true, code: `${spec.shopCode}-AD-01` },
      { key: "adminRestricted", email: `admin-restricted@shop${pad}.qa.varnam.local`, name: `QA Admin Restricted (${spec.shopCode})`, role: "admin", branchId: branchBId, mustChangePw: false, canBills: false, canPrices: false, canPerms: false, code: `${spec.shopCode}-AD-02` },
      { key: "sales1", email: `sales-1@shop${pad}.qa.varnam.local`, name: `QA Sales 1 (${spec.shopCode})`, role: "salesperson", branchId: branchAId, mustChangePw: false, canBills: false, canPrices: false, canPerms: false, code: `${spec.shopCode}-SP-01` },
      { key: "sales2", email: `sales-2@shop${pad}.qa.varnam.local`, name: `QA Sales 2 (${spec.shopCode})`, role: "salesperson", branchId: branchBId, mustChangePw: true, canBills: false, canPrices: false, canPerms: false, code: `${spec.shopCode}-SP-02` },
      { key: "cash1", email: `cash-1@shop${pad}.qa.varnam.local`, name: `QA Cash 1 (${spec.shopCode})`, role: "billing_manager", branchId: branchAId, mustChangePw: false, canBills: false, canPrices: false, canPerms: false, code: `${spec.shopCode}-CM-01` },
      { key: "cash2", email: `cash-2@shop${pad}.qa.varnam.local`, name: `QA Cash 2 (${spec.shopCode})`, role: "billing_manager", branchId: branchBId, mustChangePw: false, canBills: false, canPrices: false, canPerms: false, code: `${spec.shopCode}-CM-02` },
    ];

    const manifestUsers: ManifestShop["users"] = {};
    for (const u of userDefs) {
      const userId = await ensureUser(u.email, u.name, u.mustChangePw);
      const { data: existingMem } = await admin
        .from("shop_members")
        .select("id")
        .eq("shop_id", shopId)
        .eq("user_id", userId)
        .maybeSingle();

      let memberId: string;
      const memPayload = {
        shop_id: shopId,
        branch_id: u.branchId,
        user_id: userId,
        role: u.role,
        display_name: u.name,
        staff_code: u.code,
        product_table_access: u.role === "salesperson" ? "read_write" : "read_only",
        must_change_password: u.mustChangePw,
        can_update_bills: u.canBills,
        can_approve_prices: u.canPrices,
        can_update_permissions: u.canPerms,
        recruitment_status: "approved",
        is_active: true,
      };
      if (existingMem?.id) {
        memberId = existingMem.id as string;
        await admin.from("shop_members").update(memPayload).eq("id", memberId);
      } else {
        const { data: insMem, error: mErr } = await admin
          .from("shop_members")
          .insert(memPayload)
          .select("id")
          .single();
        if (mErr || !insMem) throw new Error(`Member insert failed (${u.email}): ${mErr?.message}`);
        memberId = insMem.id as string;
      }

      manifestUsers[u.key] = {
        userId,
        memberId,
        email: u.email,
        password: QA_PASSWORD,
        role: u.role,
        branchId: u.branchId,
      };
    }

    const sampleIds: ManifestShop["sampleIds"] = {};

    // 4. Inventory (only seed if shop has < spec.groupCount groups for idempotency)
    const { count: existingGrpCount } = await admin
      .from("dress_groups")
      .select("id", { count: "exact", head: true })
      .eq("shop_id", shopId);

    if ((existingGrpCount ?? 0) < spec.groupCount) {
      const toCreate = spec.groupCount - (existingGrpCount ?? 0);
      for (let g = 1; g <= toCreate; g++) {
        const idx = (existingGrpCount ?? 0) + g;
        const basePrice = 1200 + idx * 150;
        const costPrice = Math.floor(basePrice * 0.55) + 0.77; // Deterministic .77 leak canary
        const approvalStatus =
          idx % 10 === 0 ? "rejected" : idx % 7 === 0 ? "pending_approval" : "approved";

        const { data: grp } = await admin
          .from("dress_groups")
          .insert({
            shop_id: shopId,
            group_code: `${spec.shopCode}-G${String(idx).padStart(3, "0")}`,
            title: `${FABRICS[idx % FABRICS.length]} #${idx}`,
            category: idx % 2 === 0 ? "Saree" : "Kurti Set",
            fabric_note: FABRICS[idx % FABRICS.length],
            base_price: basePrice,
          })
          .select("id")
          .single();
        if (!grp) continue;

        const { data: dv } = await admin
          .from("design_variants")
          .insert({
            shop_id: shopId,
            group_id: grp.id,
            origin_group_id: grp.id,
            color_label: COLORS[idx % COLORS.length],
            image_urls: ["https://placehold.co/600x800/faf6f0/1b2a4a?text=QA"],
            retail_price: basePrice,
            cost_price: costPrice,
            fabric_override: FABRICS[idx % FABRICS.length],
            approval_status: approvalStatus,
            approved_by: approvalStatus === "approved" ? manifestUsers.owner1.userId : null,
            approved_at: approvalStatus === "approved" ? new Date().toISOString() : null,
            submitted_price: basePrice,
            submitted_by: manifestUsers.sales1.userId,
          })
          .select("id")
          .single();
        if (!dv) continue;

        const shortToken = generateShortToken(6);
        const tagCode = `${spec.shopCode}-${String(idx).padStart(4, "0")}`;
        const { data: tag, error: tagErr } = await admin
          .from("qr_tags")
          .insert({
            shop_id: shopId,
            seq_number: idx,
            tag_code: tagCode,
            display_code: tagCode,
            short_token: shortToken,
            batch_no: 1,
            status: "assigned",
          })
          .select("id")
          .single();
        if (tagErr) {
          console.warn(`  [warn] qr_tags insert failed for ${tagCode}: ${tagErr.message}`);
        }

        const { data: item } = await admin
          .from("dress_items")
          .insert({
            shop_id: shopId,
            variant_id: dv.id,
            size_code: idx % 3 === 0 ? "L" : "M",
            shelf_note: SHELVES[idx % SHELVES.length],
            status: "available",
            active_qr_tag_id: tag?.id ?? null,
          })
          .select("id")
          .single();

        if (approvalStatus === "approved" && !sampleIds.approvedItemId && item) {
          sampleIds.approvedItemId = item.id as string;
          sampleIds.approvedVariantId = dv.id as string;
          sampleIds.approvedGroupId = grp.id as string;
          sampleIds.approvedShortToken = shortToken;
        }
        if (approvalStatus === "pending_approval" && !sampleIds.pendingItemId && item) {
          sampleIds.pendingItemId = item.id as string;
          sampleIds.pendingVariantId = dv.id as string;
          sampleIds.pendingShortToken = shortToken;
        }
        if (approvalStatus === "rejected" && !sampleIds.rejectedShortToken) {
          sampleIds.rejectedShortToken = shortToken;
        }
      }
    }

    // Ensure QA dress_items with null active_qr_tag_id get real qr_tags rows on idempotent re-run
    const { data: untaggedItems } = await admin
      .from("dress_items")
      .select("id, variant_id")
      .eq("shop_id", shopId)
      .is("active_qr_tag_id", null)
      .order("created_at", { ascending: true })
      .limit(50);
    if (untaggedItems && untaggedItems.length > 0) {
      const { data: maxTag } = await admin
        .from("qr_tags")
        .select("seq_number")
        .eq("shop_id", shopId)
        .order("seq_number", { ascending: false })
        .limit(1)
        .maybeSingle();
      let nextSeq = Number((maxTag as { seq_number?: number } | null)?.seq_number ?? 0) + 1;
      for (const it of untaggedItems) {
        const tok = generateShortToken(6);
        const code = `${spec.shopCode}-${String(nextSeq).padStart(4, "0")}`;
        const { data: createdTag } = await admin
          .from("qr_tags")
          .insert({
            shop_id: shopId,
            seq_number: nextSeq,
            tag_code: code,
            display_code: code,
            short_token: tok,
            batch_no: 1,
            status: "assigned",
          })
          .select("id")
          .single();
        if (createdTag?.id) {
          await admin.from("dress_items").update({ active_qr_tag_id: createdTag.id }).eq("id", it.id);
        }
        nextSeq += 1;
      }
    }

    // Backfill sampleIds if re-running idempotently
    if (!sampleIds.approvedItemId || !sampleIds.approvedShortToken) {
      const { data: dv } = await admin
        .from("design_variants")
        .select("id, group_id, dress_items(id, qr_tags(short_token))")
        .eq("shop_id", shopId)
        .eq("approval_status", "approved")
        .limit(1)
        .maybeSingle();
      if (dv) {
        sampleIds.approvedVariantId = dv.id as string;
        sampleIds.approvedGroupId = dv.group_id as string;
        const firstIt = ((dv.dress_items ?? []) as Array<{ id: string; qr_tags?: { short_token?: string } | Array<{ short_token?: string }> }>)[0];
        if (firstIt) {
          sampleIds.approvedItemId = firstIt.id;
          const qr = Array.isArray(firstIt.qr_tags) ? firstIt.qr_tags[0] : firstIt.qr_tags;
          sampleIds.approvedShortToken = qr?.short_token;
        }
      }
    }
    if (!sampleIds.pendingVariantId || !sampleIds.pendingShortToken) {
      const { data: pdv } = await admin
        .from("design_variants")
        .select("id, dress_items(id, qr_tags(short_token))")
        .eq("shop_id", shopId)
        .eq("approval_status", "pending_approval")
        .limit(1)
        .maybeSingle();
      if (pdv) {
        sampleIds.pendingVariantId = pdv.id as string;
        const firstIt = ((pdv.dress_items ?? []) as Array<{ id: string; qr_tags?: { short_token?: string } | Array<{ short_token?: string }> }>)[0];
        if (firstIt) {
          sampleIds.pendingItemId = firstIt.id;
          const qr = Array.isArray(firstIt.qr_tags) ? firstIt.qr_tags[0] : firstIt.qr_tags;
          sampleIds.pendingShortToken = qr?.short_token;
        }
      }
    }

    // 5. Coupons
    const activeCode = `${spec.shopCode}SAVE10`;
    const expiredCode = `${spec.shopCode}OLD50`;
    await admin.from("shop_coupons").upsert(
      [
        {
          shop_id: shopId,
          code: activeCode,
          discount_type: "percent",
          discount_value: 10,
          max_discount_amount: 500,
          min_order_amount: 1000,
          is_active: true,
          valid_from: new Date(now - dayMs).toISOString(),
          valid_until: new Date(now + 60 * dayMs).toISOString(),
        },
        {
          shop_id: shopId,
          code: expiredCode,
          discount_type: "flat",
          discount_value: 500,
          min_order_amount: 1000,
          is_active: false,
          valid_from: new Date(now - 60 * dayMs).toISOString(),
          valid_until: new Date(now - 10 * dayMs).toISOString(),
        },
      ],
      { onConflict: "shop_id,code" }
    );
    sampleIds.activeCouponCode = activeCode;
    sampleIds.expiredCouponCode = expiredCode;

    // 6. Vault fixtures (if migration 021 applied)
    if (hasVault) {
      const { data: shared } = await admin
        .from("vault_folders")
        .upsert(
          { shop_id: shopId, name: "Shared Ops", owner_only: false, created_by: manifestUsers.owner1.userId },
          { onConflict: "shop_id,parent_id,name", ignoreDuplicates: true }
        )
        .select("id")
        .maybeSingle();
      const { data: existingShared } = shared
        ? { data: shared }
        : await admin.from("vault_folders").select("id").eq("shop_id", shopId).eq("name", "Shared Ops").maybeSingle();
      sampleIds.vaultSharedFolderId = existingShared?.id as string | undefined;

      const { data: existingPrivate } = await admin
        .from("vault_folders")
        .select("id")
        .eq("shop_id", shopId)
        .eq("name", "Tax & Margins")
        .maybeSingle();
      let privId = existingPrivate?.id as string | undefined;
      if (!privId) {
        const { data: insPriv } = await admin
          .from("vault_folders")
          .insert({ shop_id: shopId, name: "Tax & Margins", owner_only: true, created_by: manifestUsers.owner1.userId })
          .select("id")
          .single();
        privId = insPriv?.id as string | undefined;
      }
      sampleIds.vaultOwnerOnlyFolderId = privId;

      if (privId) {
        // Seed a nested subfolder with owner_only=false inside the owner_only parent
        // to regression-test recursive ancestor RLS enforcement (024_security_hardening.sql).
        const { data: existingNested } = await admin
          .from("vault_folders")
          .select("id")
          .eq("shop_id", shopId)
          .eq("parent_id", privId)
          .eq("name", "Nested Inside Private")
          .maybeSingle();
        let nestedId = existingNested?.id as string | undefined;
        if (!nestedId) {
          const { data: insNested } = await admin
            .from("vault_folders")
            .insert({
              shop_id: shopId,
              parent_id: privId,
              name: "Nested Inside Private",
              owner_only: false,
              created_by: manifestUsers.owner1.userId,
            })
            .select("id")
            .single();
          nestedId = insNested?.id as string | undefined;
        }
        (sampleIds as Record<string, string | undefined>).vaultNestedUnderOwnerOnlyFolderId = nestedId;
      }

      if (privId) {
        const { data: existingFile } = await admin
          .from("vault_files")
          .select("id")
          .eq("shop_id", shopId)
          .eq("folder_id", privId)
          .limit(1)
          .maybeSingle();
        if (existingFile?.id) {
          sampleIds.vaultOwnerOnlyFileId = existingFile.id as string;
        } else {
          const { data: insFile } = await admin
            .from("vault_files")
            .insert({
              shop_id: shopId,
              folder_id: privId,
              original_name: "qa-gst-return.pdf",
              storage_key: `vault/${shopId}/${privId}/qa-sample-${spec.shopCode}.pdf`,
              mime_type: "application/pdf",
              size_bytes: 12345,
              uploaded_by: manifestUsers.owner1.userId,
            })
            .select("id")
            .single();
          sampleIds.vaultOwnerOnlyFileId = insFile?.id as string | undefined;
        }
      }
    }

    // 7. Departments fixtures (if migration 022 applied)
    if (hasDepartments) {
      const { data: existingDept } = await admin
        .from("shop_departments")
        .select("id")
        .eq("shop_id", shopId)
        .eq("name", "Cleaning & Housekeeping")
        .maybeSingle();
      let deptId = existingDept?.id as string | undefined;
      if (!deptId) {
        const { data: insDept } = await admin
          .from("shop_departments")
          .insert({
            shop_id: shopId,
            name: "Cleaning & Housekeeping",
            description: "QA Housekeeping department",
            color_token: "sand",
            created_by: manifestUsers.owner1.userId,
          })
          .select("id")
          .single();
        deptId = insDept?.id as string | undefined;
      }
      sampleIds.departmentId = deptId;

      if (deptId) {
        const { count: rosterCnt } = await admin
          .from("department_staff")
          .select("id", { count: "exact", head: true })
          .eq("shop_id", shopId)
          .eq("department_id", deptId);
        if ((rosterCnt ?? 0) === 0) {
          await admin.from("department_staff").insert({
            shop_id: shopId,
            department_id: deptId,
            full_name: `QA Cleaner (${spec.shopCode})`,
            phone: "9840099999",
            role_title: "Cleaning Staff",
            shift_note: "Morning 9 AM – 6 PM",
            compensation_note: "INR 14,000.77/mo (OWNER SECRET)",
            status: "active",
            created_by: manifestUsers.owner1.userId,
          });
        }
      }
    }

    // 8. Sample invoice fixture with customer_phone + customer_email + public_token (for Suite G9 PII masking test)
    const sampleInvNo = `REC-${spec.shopCode}-00001`;
    const { data: existingInv } = await admin
      .from("invoices")
      .select("id, public_token, customer_phone, customer_email")
      .eq("shop_id", shopId)
      .eq("invoice_number", sampleInvNo)
      .maybeSingle();
    if (existingInv?.public_token) {
      sampleIds.sampleReceiptPublicToken = existingInv.public_token as string;
    } else {
      const { data: insInv } = await admin
        .from("invoices")
        .insert({
          shop_id: shopId,
          branch_id: branchAId,
          invoice_number: sampleInvNo,
          transaction_id: `${spec.shopCode}-TXN-0001`,
          invoice_type: "simple_receipt",
          customer_name: "QA Test Customer",
          customer_phone: "9840012345",
          customer_email: "customer.pii@qa.varnam.local",
          subtotal: 1500,
          discount_amount: 0,
          tax_amount: 0,
          grand_total: 1500,
          status: "completed",
          payment_mode: "cash",
          created_by: manifestUsers.owner1.userId,
        })
        .select("id, public_token")
        .single();
      if (insInv?.public_token) {
        sampleIds.sampleReceiptPublicToken = insInv.public_token as string;
      }
      // Keep next_invoice_seq ahead of seeded REC-<shopCode>-00001
      await admin
        .from("shops")
        .update({ next_invoice_seq: 2 })
        .eq("id", shopId)
        .lt("next_invoice_seq", 2);
    }

    manifestShops.push({
      shopCode: spec.shopCode,
      shopId,
      name: spec.markerName,
      state: spec.state,
      branchAId,
      branchBId,
      users: manifestUsers,
      sampleIds,
    });
  }

  const outDir = path.join(process.cwd(), "tmp");
  fs.mkdirSync(outDir, { recursive: true });
  const manifestPath = path.join(outDir, "qa-seed-manifest.json");
  fs.writeFileSync(
    manifestPath,
    JSON.stringify({ generatedAt: new Date().toISOString(), shops: manifestShops }, null, 2)
  );
  console.log(`\nDONE! Seeded ${manifestShops.length} shops (${manifestShops.length * 8} auth users).`);
  console.log(`Manifest saved to ${manifestPath} (gitignored).`);
}

seed().catch((err) => {
  console.error("QA Seed failed:", err);
  process.exit(1);
});
