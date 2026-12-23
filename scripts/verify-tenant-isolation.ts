/**
 * Automated Multi-Tenant Isolation & Security Verification Suite (Suites A–E).
 * Reads tmp/qa-seed-manifest.json and tests against QA_BASE_URL (default http://localhost:3001)
 * plus direct Supabase RLS queries using authenticated user JWTs (NOT service role).
 */
import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";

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

const BASE_URL = (process.env.QA_BASE_URL || "http://localhost:3001").replace(/\/+$/, "");
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";
const MANIFEST_PATH = path.join(process.cwd(), "tmp", "qa-seed-manifest.json");

if (!fs.existsSync(MANIFEST_PATH)) {
  console.error("Manifest not found at tmp/qa-seed-manifest.json. Run qa:seed first.");
  process.exit(1);
}

interface ManifestUser {
  userId: string;
  memberId: string;
  email: string;
  password: string;
  role: string;
  branchId: string;
}

interface ManifestShop {
  shopCode: string;
  shopId: string;
  name: string;
  state: string;
  branchAId: string;
  branchBId: string;
  users: Record<string, ManifestUser>;
  sampleIds: Record<string, string | undefined>;
}

const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8")) as { shops: ManifestShop[] };
const shop1 = manifest.shops.find((s) => s.shopCode === "QA01")!;
const shop2 = manifest.shops.find((s) => s.shopCode === "QA02")!;
const shop9 = manifest.shops.find((s) => s.shopCode === "QA09")!;
const shop10 = manifest.shops.find((s) => s.shopCode === "QA10")!;

interface CheckResult {
  suite: string;
  name: string;
  passed: boolean;
  detail: string;
}

const results: CheckResult[] = [];
function record(suite: string, name: string, passed: boolean, detail: string) {
  results.push({ suite, name, passed, detail });
  console.log(`${passed ? "PASS" : "FAIL"} [${suite}] ${name} — ${detail}`);
}

function truncBody(text: string, max = 180): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? flat.slice(0, max) + "..." : flat;
}

function fmtFail(status: number, text: string): string {
  return `status=${status} body=${truncBody(text)}`;
}

function hasKeyDeep(obj: unknown, targetKey: string): boolean {
  if (!obj || typeof obj !== "object") return false;
  if (Array.isArray(obj)) return obj.some((it) => hasKeyDeep(it, targetKey));
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    if (k === targetKey) return true;
    if (hasKeyDeep(v, targetKey)) return true;
  }
  return false;
}

async function signInAs(user: ManifestUser) {
  const client = createClient(SUPABASE_URL, ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await client.auth.signInWithPassword({
    email: user.email,
    password: user.password,
  });
  if (error || !data.session) {
    throw new Error(`Sign-in failed for ${user.email}: ${error?.message}`);
  }
  // Supabase SSR cookie format
  const projectRef = new URL(SUPABASE_URL).hostname.split(".")[0];
  const cookieVal = `base64-${Buffer.from(JSON.stringify(data.session)).toString("base64url")}`;
  return {
    client,
    token: data.session.access_token,
    cookieHeader: `sb-${projectRef}-auth-token=${cookieVal}`,
  };
}

async function apiReq(
  cookieHeader: string,
  method: string,
  urlPath: string,
  body?: unknown
) {
  const res = await fetch(`${BASE_URL}${urlPath}`, {
    method,
    headers: {
      Cookie: cookieHeader,
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, json, text };
}

async function run() {
  console.log(`=== Varnam Tenant-Isolation & Security Verification (${BASE_URL}) ===\n`);

  const owner1 = await signInAs(shop1.users.owner1);
  const adminFull1 = await signInAs(shop1.users.adminFull);
  const adminRestr1 = await signInAs(shop1.users.adminRestricted);
  const sales1 = await signInAs(shop1.users.sales1);
  const cash1 = await signInAs(shop1.users.cash1);
  const owner9 = await signInAs(shop9.users.owner1);
  const owner10 = await signInAs(shop10.users.owner1);

  // --- Suite A: Cross-Tenant Isolation (Shop 01 -> Shop 02 IDs) ---
  if (shop2.sampleIds.approvedItemId) {
    const r = await apiReq(owner1.cookieHeader, "PATCH", `/api/intake/products-table/${shop2.sampleIds.approvedItemId}`, { shelf_note: "hack" });
    record("A", "Cross-tenant products-table PATCH blocked", r.status === 403 || r.status === 404, `status=${r.status}`);
  }
  if (shop2.sampleIds.approvedShortToken) {
    const r = await apiReq(cash1.cookieHeader, "GET", `/api/billing/scan?code=${shop2.sampleIds.approvedShortToken}`);
    record("A", "Cross-tenant billing scan blocked", r.status === 403 || r.status === 404, `status=${r.status}`);
  }
  if (shop2.sampleIds.vaultOwnerOnlyFileId) {
    const r = await apiReq(owner1.cookieHeader, "GET", `/api/admin/vault/files/${shop2.sampleIds.vaultOwnerOnlyFileId}/download`);
    record("A", "Cross-tenant Vault file download blocked", r.status === 403 || r.status === 404, `status=${r.status}`);
  }
  if (shop2.sampleIds.departmentId) {
    const r = await apiReq(owner1.cookieHeader, "GET", `/api/admin/departments/${shop2.sampleIds.departmentId}/staff`);
    record("A", "Cross-tenant Department staff GET blocked", r.status === 403 || r.status === 404, `status=${r.status}`);
  }

  // Direct Supabase RLS checks as Shop 01 Owner JWT (require error === null && rows === 0, or 42501 permission denied)
  for (const tbl of ["shops", "shop_members", "dress_groups", "design_variants", "dress_items", "invoices", "invoice_returns", "vault_folders", "vault_files", "shop_departments", "department_staff"]) {
    const filterCol = tbl === "shops" ? "id" : "shop_id";
    const { data, error } = await owner1.client.from(tbl).select("id").eq(filterCol, shop2.shopId).limit(5);
    const isPermDenied = error?.code === "42501";
    const ok = (error === null && Array.isArray(data) && data.length === 0) || isPermDenied;
    record(
      "A-RLS",
      `RLS blocks Shop 01 JWT reading Shop 02 ${tbl}`,
      ok,
      error ? `err(${error.code ?? "?"})=${error.message}` : `rows=${data?.length ?? 0}`
    );
  }

  // --- Suite B: Role Boundaries & Privilege Escalation ---
  const sAdmin = await apiReq(sales1.cookieHeader, "GET", "/api/admin/members");
  record("B", "Salesperson blocked on /api/admin/members", sAdmin.status === 403, `status=${sAdmin.status}`);
  const sVault = await apiReq(sales1.cookieHeader, "GET", "/api/admin/vault");
  record("B", "Salesperson blocked on /api/admin/vault", sVault.status === 403, `status=${sVault.status}`);
  const cVault = await apiReq(cash1.cookieHeader, "GET", "/api/admin/vault");
  record("B", "Cash Manager blocked on /api/admin/vault", cVault.status === 403, `status=${cVault.status}`);

  if (shop1.sampleIds.pendingVariantId) {
    const rDeny = await apiReq(adminRestr1.cookieHeader, "POST", "/api/admin/approvals/stamp", {
      ids: [shop1.sampleIds.pendingVariantId],
      decision: "approved",
    });
    record("B", "Restricted admin (can_approve_prices=false) blocked on approvals/stamp", rDeny.status === 403, rDeny.status === 403 ? `status=403` : fmtFail(rDeny.status, rDeny.text));
    const rAllow = await apiReq(adminFull1.cookieHeader, "POST", "/api/admin/approvals/stamp", {
      ids: [shop1.sampleIds.pendingVariantId],
      decision: "approved",
    });
    record("B", "Full admin (can_approve_prices=true) allowed on approvals/stamp", rAllow.status === 200, rAllow.status === 200 ? `status=200` : fmtFail(rAllow.status, rAllow.text));
  }

  const aPerm = await apiReq(adminFull1.cookieHeader, "PATCH", `/api/admin/staff/${shop1.users.adminRestricted.memberId}/admin-permissions`, {
    can_approve_prices: true,
  });
  record("B", "Admin blocked from toggling admin-permissions", aPerm.status === 403, `status=${aPerm.status}`);

  const aDept = await apiReq(adminFull1.cookieHeader, "POST", "/api/admin/departments", { name: "Unauthorized Dept" });
  record("B", "Admin blocked from creating departments", aDept.status === 403, `status=${aDept.status}`);

  const superAdm = await apiReq(owner1.cookieHeader, "GET", "/api/super-admin/tenants");
  record("B", "Shop Owner blocked on /api/super-admin/tenants", superAdm.status === 403, `status=${superAdm.status}`);

  // --- Suite C: Cross-Branch Isolation ---
  const crossBranchReset = await apiReq(
    adminFull1.cookieHeader,
    "POST",
    `/api/admin/staff/${shop1.users.sales2.memberId}/reset-password`,
    { temp_password: "TempPassword123!" }
  );
  record("C", "Branch A admin blocked resetting Branch B sales-2 password", crossBranchReset.status === 403, `status=${crossBranchReset.status}`);

  // --- Suite D: Sensitive Field Redaction & Visibility ---
  if (shop1.sampleIds.approvedShortToken) {
    const pub = await fetch(`${BASE_URL}/api/public/qr/${shop1.sampleIds.approvedShortToken}`);
    const pubJson = await pub.json().catch(() => null);
    record(
      "D",
      "Public QR exposes retail_price and strips cost_price",
      pub.status === 200 && !hasKeyDeep(pubJson, "cost_price") && hasKeyDeep(pubJson, "retail_price"),
      `status=${pub.status}, hasCost=${hasKeyDeep(pubJson, "cost_price")}`
    );
  }

  const sItems = await apiReq(sales1.cookieHeader, "GET", "/api/intake/items?filter=all");
  const sItemsList = ((sItems.json as { items?: Array<Record<string, unknown>> } | null)?.items) ?? [];
  const hasSalePrice = sItemsList.length > 0 && typeof sItemsList[0].sale_price === "number";
  record(
    "D",
    "Salesperson intake items return >=1 row with sale_price and strip cost_price",
    sItems.status === 200 && sItemsList.length >= 1 && hasSalePrice && !hasKeyDeep(sItems.json, "cost_price"),
    `status=${sItems.status}, items=${sItemsList.length}, hasSalePrice=${hasSalePrice}, hasCost=${hasKeyDeep(sItems.json, "cost_price")}`
  );

  if (shop1.sampleIds.vaultOwnerOnlyFolderId) {
    const admVault = await apiReq(adminFull1.cookieHeader, "GET", "/api/admin/vault");
    const leaksOwnerOnly = String(admVault.text).includes(shop1.sampleIds.vaultOwnerOnlyFolderId);
    record("D", "Admin GET /api/admin/vault excludes owner_only folder", admVault.status === 200 && !leaksOwnerOnly, `leaked=${leaksOwnerOnly}`);
  }

  if (shop1.sampleIds.departmentId) {
    const admDeptStaff = await apiReq(adminFull1.cookieHeader, "GET", `/api/admin/departments/${shop1.sampleIds.departmentId}/staff`);
    const leaksComp = hasKeyDeep(admDeptStaff.json, "compensation_note");
    record("D", "Admin GET department staff strips compensation_note", admDeptStaff.status === 200 && !leaksComp, `leaked=${leaksComp}`);
  }

  // --- Suite E: Business Logic, Subscription & Input Guardrails ---
  if (shop1.sampleIds.pendingShortToken) {
    const pScan = await apiReq(cash1.cookieHeader, "GET", `/api/billing/scan?code=${shop1.sampleIds.pendingShortToken}`);
    record("E", "Pending variant blocked at billing scan (409)", pScan.status === 409, `status=${pScan.status}`);
  }

  if (shop1.sampleIds.approvedItemId) {
    const div0 = await apiReq(owner1.cookieHeader, "POST", "/api/intake/products-table/bulk-price", {
      itemIds: [shop1.sampleIds.approvedItemId],
      operator: "/",
      operand: 0,
      rounding: "nearest_1",
    });
    record("E", "Bulk price math rejects / 0 with 400", div0.status === 400, `status=${div0.status}`);
  }

  const sub9 = await apiReq(owner9.cookieHeader, "GET", "/api/admin/subscription");
  record("E", "Expired shop (QA09) can still read /api/admin/subscription", sub9.status === 200, sub9.status === 200 ? "status=200" : fmtFail(sub9.status, sub9.text));
  const write9 = await apiReq(owner9.cookieHeader, "POST", "/api/admin/departments", { name: "Blocked Expired Dept" });
  record("E", "Expired shop (QA09) fails closed on writes (402/403)", write9.status === 402 || write9.status === 403, (write9.status === 402 || write9.status === 403) ? `status=${write9.status}` : fmtFail(write9.status, write9.text));
  const write10 = await apiReq(owner10.cookieHeader, "POST", "/api/admin/departments", { name: "Blocked Locked Dept" });
  record("E", "Locked shop (QA10) fails closed on writes (402/403)", write10.status === 402 || write10.status === 403, (write10.status === 402 || write10.status === 403) ? `status=${write10.status}` : fmtFail(write10.status, write10.text));

  const badMime = await apiReq(owner1.cookieHeader, "POST", "/api/admin/vault/files/presign", {
    filename: "evil.html",
    mimeType: "text/html",
    sizeBytes: 1024,
  });
  record("E", "Vault presign rejects .html / text/html (400)", badMime.status === 400, `status=${badMime.status}`);

  const spoofKey = await apiReq(owner1.cookieHeader, "POST", "/api/admin/vault/files", {
    storageKey: `vault/${shop2.shopId}/root/spoof.pdf`,
    originalName: "spoof.pdf",
    mimeType: "application/pdf",
    sizeBytes: 1024,
  });
  record("E", "Vault finalize rejects spoofed cross-tenant storageKey (403)", spoofKey.status === 403, `status=${spoofKey.status}`);

  // --- Suite F: 024_security_hardening.sql Regression Checks ---
  // F1. Direct PostgREST PATCH on shop_members as adminFull must fail / affect 0 rows
  const { data: escalated, error: escErr } = await adminFull1.client
    .from("shop_members")
    .update({ role: "owner", can_approve_prices: true })
    .eq("id", shop1.users.adminRestricted.memberId)
    .select("id, role");
  const escBlocked = Boolean(escErr) || (Array.isArray(escalated) && escalated.length === 0);
  record(
    "F",
    "Direct PostgREST PATCH on shop_members as admin blocked",
    escBlocked,
    escErr ? `err(${escErr.code ?? "?"})=${escErr.message}` : `rows=${escalated?.length ?? 0}`
  );

  // F2. Direct PostgREST SELECT compensation_note on department_staff as adminFull denied (42501)
  const { error: compErr } = await adminFull1.client
    .from("department_staff")
    .select("id, compensation_note")
    .eq("shop_id", shop1.shopId)
    .limit(1);
  record(
    "F",
    "Direct PostgREST SELECT compensation_note denied for admin",
    Boolean(compErr) && compErr?.code === "42501",
    compErr ? `err(${compErr.code ?? "?"})=${compErr.message}` : "ERROR: compensation_note readable!"
  );

  const { error: safeDeptErr } = await adminFull1.client
    .from("department_staff")
    .select("id, full_name, role_title")
    .eq("shop_id", shop1.shopId)
    .limit(5);
  record(
    "F",
    "Direct PostgREST SELECT non-sensitive department_staff columns works for admin",
    safeDeptErr === null,
    safeDeptErr ? `err=${safeDeptErr.message}` : "ok"
  );

  // F3. Nested owner_only=false Vault subfolder under owner_only=true parent hidden via RLS
  if (shop1.sampleIds.vaultNestedUnderOwnerOnlyFolderId) {
    const { data: nestedRows, error: nestedErr } = await adminFull1.client
      .from("vault_folders")
      .select("id, name, owner_only")
      .eq("id", shop1.sampleIds.vaultNestedUnderOwnerOnlyFolderId);
    const hidden = nestedErr === null && Array.isArray(nestedRows) && nestedRows.length === 0;
    record(
      "F",
      "Recursive Vault RLS hides nested subfolder under owner_only parent",
      hidden,
      nestedErr ? `err=${nestedErr.message}` : `rows=${nestedRows?.length ?? 0}`
    );
  }

  // F4. Checkout rejects excessive manual discount without valid PIN (403)
  if (shop1.sampleIds.approvedItemId) {
    const excessive = await apiReq(cash1.cookieHeader, "POST", "/api/billing/checkout", {
      items: [
        {
          dress_item_id: shop1.sampleIds.approvedItemId,
          description: "Discount Cap Test",
          qty: 1,
          unit_price: 1350,
        },
      ],
      discount_type: "percent",
      discount_value: 90,
      discount_amount: 1215,
      payments: [{ method: "cash", amount: 135 }],
    });
    record(
      "F",
      "Checkout rejects excessive manual discount without PIN (403)",
      excessive.status === 403,
      `status=${excessive.status} body=${truncBody(excessive.text, 120)}`
    );
  }

  // F5. Malformed cookie returns clean JSON 401 (never 500)
  const projectRef = new URL(SUPABASE_URL).hostname.split(".")[0];
  const badCk = await fetch(`${BASE_URL}/api/auth/me`, {
    headers: { Cookie: `sb-${projectRef}-auth-token=base64-NOTJSON!!!` },
  });
  const badCkText = await badCk.text();
  let badCkIsJson = false;
  try {
    JSON.parse(badCkText);
    badCkIsJson = true;
  } catch {}
  record(
    "F",
    "Malformed auth cookie returns clean JSON 401",
    badCk.status === 401 && badCkIsJson,
    `status=${badCk.status}, isJson=${badCkIsJson}`
  );

  // F6. Admin GET /api/admin/vault omits uploaded_by_email
  const admVaultFiles = await apiReq(adminFull1.cookieHeader, "GET", "/api/admin/vault");
  const leaksUploaderEmail = hasKeyDeep(admVaultFiles.json, "uploaded_by_email");
  record(
    "F",
    "Admin GET /api/admin/vault omits uploaded_by_email",
    admVaultFiles.status === 200 && !leaksUploaderEmail,
    `status=${admVaultFiles.status}, hasUploadedByEmail=${leaksUploaderEmail}`
  );

  // F7. Pre-reset JWT rejected immediately after Owner reset-password
  const preReset = await signInAs(shop1.users.sales1);
  const resetRes = await apiReq(
    owner1.cookieHeader,
    "POST",
    `/api/admin/staff/${shop1.users.sales1.memberId}/reset-password`,
    { temp_password: shop1.users.sales1.password }
  );
  if (resetRes.status === 200) {
    const afterResetMe = await apiReq(preReset.cookieHeader, "GET", "/api/auth/me");
    const afterResetFirstLogin = await apiReq(
      preReset.cookieHeader,
      "POST",
      "/api/auth/first-login-password",
      {
        current_password: shop1.users.sales1.password,
        new_password: shop1.users.sales1.password,
        confirm_password: shop1.users.sales1.password,
      }
    );
    record(
      "F",
      "Pre-reset JWT immediately rejected on /api/auth/me (401)",
      afterResetMe.status === 401,
      `status=${afterResetMe.status}`
    );
    record(
      "F",
      "Pre-reset JWT immediately rejected on /api/auth/first-login-password (401)",
      afterResetFirstLogin.status === 401,
      `status=${afterResetFirstLogin.status}`
    );
    // Restore sales1 back to normal state via a fresh login after reset
    const freshSales1 = await signInAs(shop1.users.sales1);
    await apiReq(freshSales1.cookieHeader, "POST", "/api/auth/first-login-password", {
      current_password: shop1.users.sales1.password,
      new_password: shop1.users.sales1.password,
      confirm_password: shop1.users.sales1.password,
    });
  } else {
    record("F", "Owner reset-password for F7 setup succeeded", false, fmtFail(resetRes.status, resetRes.text));
  }

  const passed = results.filter((r) => r.passed).length;
  const failed = results.filter((r) => !r.passed).length;
  console.log(`\n=== SUMMARY: ${passed} PASS / ${failed} FAIL (${results.length} total) ===`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error("Isolation suite crashed:", err);
  process.exit(1);
});
