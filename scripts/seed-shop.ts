/**
 * Shop Bootstrap Script — scripts/seed-shop.ts
 *
 * Usage:
 *   OWNER_EMAIL=owner@varnam.in SHOP_CODE=VRN SHOP_NAME="Varnam Boutique" SHOP_PIN=1234 npx tsx scripts/seed-shop.ts
 *
 * Creates Shop #1, hashes the 4-digit handover PIN via scrypt, binds an existing
 * Supabase Auth user as 'owner' in shop_members, and optionally generates an
 * initial 50-tag QR batch (set SEED_TAGS=50).
 */
import fs from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { hashPin } from "../src/lib/pin-hash";

// Load .env.local if present
if (fs.existsSync(".env.local")) {
  for (const line of fs.readFileSync(".env.local", "utf8").split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && !process.env[m[1]]) {
      process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, "");
    }
  }
}

async function main() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    throw new Error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
  }

  const shopCode = (process.env.SHOP_CODE || "VRN").toUpperCase();
  const shopName = process.env.SHOP_NAME || "Varnam Boutique";
  const shopPin = process.env.SHOP_PIN || "1234";
  const ownerEmail = process.env.OWNER_EMAIL?.trim();
  const seedTagsCount = Number(process.env.SEED_TAGS || "50");

  if (!/^\d{4}$/.test(shopPin)) {
    throw new Error("SHOP_PIN must be exactly 4 digits");
  }

  const admin = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // 1. Upsert shop
  const { data: existing } = await admin
    .from("shops")
    .select("id, shop_code")
    .eq("shop_code", shopCode)
    .maybeSingle();

  let shopId: string;
  if (existing) {
    shopId = existing.id;
    console.log(`Shop ${shopCode} already exists (${shopId})`);
  } else {
    const { data: created, error } = await admin
      .from("shops")
      .insert({
        shop_code: shopCode,
        name: shopName,
        billing_mode: "tax_invoice",
        is_tax_inclusive: true,
        show_public_prices: true,
        staff_pin_hash: hashPin(shopPin),
      })
      .select("id")
      .single();
    if (error || !created) throw error || new Error("Failed to create shop");
    shopId = created.id;
    console.log(`Created shop ${shopCode} (${shopId})`);
  }

  // 2. Bind owner if OWNER_EMAIL provided (paginate across all auth users)
  if (ownerEmail) {
    const perPage = 200;
    let ownerUser: { id: string; email?: string } | undefined;
    for (let page = 1; ; page++) {
      const { data: listData, error: listErr } = await admin.auth.admin.listUsers({ page, perPage });
      if (listErr) throw listErr;
      const users = listData?.users ?? [];
      ownerUser = users.find((u) => u.email?.toLowerCase() === ownerEmail.toLowerCase());
      if (ownerUser || users.length < perPage) break;
    }
    if (!ownerUser) {
      console.warn(`Owner user "${ownerEmail}" not found in Supabase Auth. Create it first in Dashboard.`);
    } else {
      const { error: memErr } = await admin.from("shop_members").upsert(
        {
          shop_id: shopId,
          user_id: ownerUser.id,
          role: "owner",
          is_active: true,
        },
        { onConflict: "shop_id,user_id" }
      );
      if (memErr) throw memErr;
      console.log(`Bound ${ownerEmail} as owner of ${shopCode}`);
    }
  }

  // 3. Optionally generate initial QR tag batch
  if (seedTagsCount > 0) {
    const { data: batch, error: batchErr } = await admin.rpc("generate_qr_batch", {
      p_shop_id: shopId,
      p_count: seedTagsCount,
    });
    if (batchErr) throw batchErr;
    console.log(`Generated initial QR batch:`, {
      batch_no: (batch as { batch_no?: number })?.batch_no,
      count: seedTagsCount,
    });
  }

  console.log("Seed complete.");
}

main().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
