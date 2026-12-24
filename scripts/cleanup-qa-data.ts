/**
 * Clean teardown script for QA seeded data ONLY.
 * SAFETY: Aborts immediately unless ALLOW_QA_SEED=true.
 * Deletes ONLY QA01..QA10 / QA-SHOP-* shops, @qa.varnam.local auth users, and tmp/qa-seed-manifest.json.
 */
import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";

if (process.env.ALLOW_QA_SEED !== "true") {
  console.error("ABORT: Set ALLOW_QA_SEED=true to run scripts/cleanup-qa-data.ts");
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

const QA_CODES = ["QA01", "QA02", "QA03", "QA04", "QA05", "QA06", "QA07", "QA08", "QA09", "QA10"];

async function cleanup() {
  console.log("=== Varnam QA Data Cleanup (ALLOW_QA_SEED=true) ===");

  // 1. Delete QA shops (cascades shop_members, dress_groups, variants, items, qr_tags, coupons, vault, departments)
  const { data: qaShops } = await admin
    .from("shops")
    .select("id, shop_code, name")
    .in("shop_code", QA_CODES);

  for (const s of qaShops ?? []) {
    if (!String(s.name).startsWith("QA-SHOP-")) {
      console.warn(`SKIPPING non-QA-marked shop ${s.shop_code} (${s.name})`);
      continue;
    }
    const { error } = await admin.from("shops").delete().eq("id", s.id);
    if (error && /last active owner/i.test(error.message)) {
      console.warn(
        `BLOCKED delete shop ${s.shop_code} by last-active-owner trigger. Run in Supabase SQL Editor:\n` +
        `  ALTER TABLE shop_members DISABLE TRIGGER USER; DELETE FROM shops WHERE shop_code = '${s.shop_code}' AND name LIKE 'QA-SHOP-%'; ALTER TABLE shop_members ENABLE TRIGGER USER;`
      );
    } else {
      console.log(error ? `FAIL delete shop ${s.shop_code}: ${error.message}` : `Deleted shop ${s.shop_code} (${s.name})`);
    }
  }

  // 2. Delete all @qa.varnam.local Auth users (collect all IDs first to avoid pagination offset drift)
  const usersToDelete: Array<{ id: string; email: string }> = [];
  const perPage = 200;
  for (let page = 1; ; page++) {
    const { data: list, error: listErr } = await admin.auth.admin.listUsers({ page, perPage });
    if (listErr) throw listErr;
    const users = list?.users ?? [];
    for (const u of users) {
      const email = u.email?.toLowerCase() ?? "";
      if (email.endsWith(".qa.varnam.local") || email.endsWith("@qa.varnam.local")) {
        usersToDelete.push({ id: u.id, email });
      }
    }
    if (users.length < perPage) break;
  }

  let deletedUsers = 0;
  for (const u of usersToDelete) {
    const { error } = await admin.auth.admin.deleteUser(u.id);
    if (!error) {
      deletedUsers++;
    } else {
      console.warn(`FAIL delete auth user ${u.email} (${u.id}): ${error.message}`);
    }
  }
  console.log(`Deleted ${deletedUsers} of ${usersToDelete.length} @qa.varnam.local auth user(s).`);

  // Verify 0 matching @qa.varnam.local auth users remain
  let remainingUsers = 0;
  for (let page = 1; ; page++) {
    const { data: list, error: listErr } = await admin.auth.admin.listUsers({ page, perPage });
    if (listErr) throw listErr;
    const users = list?.users ?? [];
    for (const u of users) {
      const email = u.email?.toLowerCase() ?? "";
      if (email.endsWith(".qa.varnam.local") || email.endsWith("@qa.varnam.local")) {
        remainingUsers++;
      }
    }
    if (users.length < perPage) break;
  }
  if (remainingUsers > 0) {
    console.warn(`WARNING: ${remainingUsers} @qa.varnam.local auth user(s) still remain after cleanup.`);
  } else {
    console.log("Verified: 0 @qa.varnam.local auth users remain.");
  }

  // 3. Remove manifest
  const manifestPath = path.join(process.cwd(), "tmp", "qa-seed-manifest.json");
  if (fs.existsSync(manifestPath)) {
    fs.unlinkSync(manifestPath);
    console.log("Removed tmp/qa-seed-manifest.json");
  }

  console.log("=== QA Cleanup complete ===");
}

cleanup().catch((err) => {
  console.error("Cleanup failed:", err);
  process.exit(1);
});
