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
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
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
    // Revert pendingVariantId back to pending_approval so Suite E tests a genuinely pending tag
    if (SERVICE_KEY && rAllow.status === 200) {
      const revertClient = createClient(SUPABASE_URL, SERVICE_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      await revertClient
        .from("design_variants")
        .update({ approval_status: "pending_approval", approved_by: null, approved_at: null })
        .eq("id", shop1.sampleIds.pendingVariantId);
    }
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

  // --- Suite G: 028_mantis_closure.sql & Mantis Audit Regression Checks ---
  const anonClient = createClient(SUPABASE_URL, ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const serviceClient = SERVICE_KEY
    ? createClient(SUPABASE_URL, SERVICE_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
      })
    : null;

  // G1. Unauthenticated anon PostgREST RPC calls must fail
  for (const [fnName, args] of [
    ["get_shop_subscription_status", { p_shop_id: shop1.shopId }],
    [
      "get_owner_kpi_summary",
      {
        p_shop_id: shop1.shopId,
        p_branch_id: null,
        p_from: new Date(Date.now() - 86400000).toISOString(),
        p_to: new Date().toISOString(),
      },
    ],
  ] as const) {
    const rpcRes = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fnName}`, {
      method: "POST",
      headers: {
        apikey: ANON_KEY,
        Authorization: `Bearer ${ANON_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(args),
    });
    const rpcText = await rpcRes.text();
    const blocked =
      rpcRes.status === 401 ||
      rpcRes.status === 403 ||
      rpcRes.status === 404 ||
      rpcText.includes("42501") ||
      rpcText.toLowerCase().includes("permission denied");
    record(
      "G",
      `Anon PostgREST RPC ${fnName} blocked`,
      blocked,
      `status=${rpcRes.status} body=${truncBody(rpcText, 120)}`
    );
  }
  void anonClient;

  // G2. Column-level SELECT lockdown for sales1
  const { error: pinErr } = await sales1.client
    .from("shops")
    .select("staff_pin_hash")
    .eq("id", shop1.shopId)
    .limit(1);
  record(
    "G",
    "Direct PostgREST SELECT shops.staff_pin_hash denied for sales1 (42501)",
    Boolean(pinErr) && pinErr?.code === "42501",
    pinErr ? `err(${pinErr.code ?? "?"})=${pinErr.message}` : "ERROR: staff_pin_hash readable!"
  );

  const { data: safeShop, error: safeShopErr } = await sales1.client
    .from("shops")
    .select("id, name")
    .eq("id", shop1.shopId)
    .limit(1);
  record(
    "G",
    "Direct PostgREST SELECT shops.id,name works for sales1",
    safeShopErr === null && Array.isArray(safeShop) && safeShop.length === 1,
    safeShopErr ? `err(${safeShopErr.code ?? "?"})=${safeShopErr.message}` : `rows=${safeShop?.length ?? 0}`
  );

  const { error: costErr } = await sales1.client
    .from("design_variants")
    .select("cost_price")
    .eq("shop_id", shop1.shopId)
    .limit(1);
  record(
    "G",
    "Direct PostgREST SELECT design_variants.cost_price denied for sales1 (42501)",
    Boolean(costErr) && costErr?.code === "42501",
    costErr ? `err(${costErr.code ?? "?"})=${costErr.message}` : "ERROR: cost_price readable!"
  );

  const { data: safeVar, error: safeVarErr } = await sales1.client
    .from("design_variants")
    .select("id, retail_price")
    .eq("shop_id", shop1.shopId)
    .limit(1);
  record(
    "G",
    "Direct PostgREST SELECT design_variants.id,retail_price works for sales1",
    safeVarErr === null && Array.isArray(safeVar) && safeVar.length >= 1,
    safeVarErr ? `err(${safeVarErr.code ?? "?"})=${safeVarErr.message}` : `rows=${safeVar?.length ?? 0}`
  );

  // G3. Direct PostgREST INSERT into audit_logs as sales1 must fail
  const { error: auditInsErr } = await sales1.client.from("audit_logs").insert({
    shop_id: shop1.shopId,
    branch_id: shop1.branchAId,
    actor_user_id: shop1.users.sales1.userId,
    actor_role: "salesperson",
    action: "forged.audit.entry",
    entity_type: "test",
    entity_id: shop1.shopId,
  });
  record(
    "G",
    "Direct PostgREST INSERT into audit_logs denied for sales1",
    Boolean(auditInsErr) && (auditInsErr?.code === "42501" || auditInsErr?.message.toLowerCase().includes("row-level security") || auditInsErr?.message.toLowerCase().includes("permission denied")),
    auditInsErr ? `err(${auditInsErr.code ?? "?"})=${auditInsErr.message}` : "ERROR: audit_logs insert succeeded!"
  );

  // G4. Direct PostgREST INSERT into design_variants with approval_status='approved' as sales1 must fail
  let sampleGroupId: string | null = null;
  if (serviceClient) {
    const { data: gRow } = await serviceClient
      .from("dress_groups")
      .select("id")
      .eq("shop_id", shop1.shopId)
      .limit(1)
      .maybeSingle();
    sampleGroupId = (gRow?.id as string | undefined) ?? null;
  }
  const { error: varInsErr } = await sales1.client.from("design_variants").insert({
    shop_id: shop1.shopId,
    group_id: sampleGroupId ?? shop1.shopId,
    color_label: "FORGED_APPROVED",
    image_urls: ["https://example.com/forged-test.jpg"],
    retail_price: 999,
    approval_status: "approved",
  });
  record(
    "G",
    "Direct PostgREST INSERT into design_variants (approved) denied for sales1",
    Boolean(varInsErr) && (varInsErr?.code === "42501" || varInsErr?.message.toLowerCase().includes("row-level security") || varInsErr?.message.toLowerCase().includes("permission denied")),
    varInsErr ? `err(${varInsErr.code ?? "?"})=${varInsErr.message}` : "ERROR: design_variants insert succeeded!"
  );

  // G5. PATCH /api/admin/settings as adminFull1 attempting owner-only fields -> 403
  for (const [field, val] of [
    ["upi_id", "hack@upi"],
    ["gstin", "29ABCDE1234F1Z5"],
    ["billing_mode", "tax_invoice"],
  ] as const) {
    const sRes = await apiReq(adminFull1.cookieHeader, "PATCH", "/api/admin/settings", {
      [field]: val,
    });
    record(
      "G",
      `PATCH /api/admin/settings blocks adminFull1 editing ${field} (403)`,
      sRes.status === 403,
      sRes.status === 403 ? `status=403` : fmtFail(sRes.status, sRes.text)
    );
  }

  // G6. Cross-branch PATCH/DELETE /api/admin/members & table-permission as Branch A adminFull1 targeting Branch B sales2 -> 403
  const cbPatch = await apiReq(adminFull1.cookieHeader, "PATCH", "/api/admin/members", {
    member_id: shop1.users.sales2.memberId,
    is_active: false,
  });
  record(
    "G",
    "Cross-branch PATCH /api/admin/members blocked for Branch A admin (403)",
    cbPatch.status === 403,
    cbPatch.status === 403 ? "status=403" : fmtFail(cbPatch.status, cbPatch.text)
  );
  const cbDel = await apiReq(adminFull1.cookieHeader, "DELETE", "/api/admin/members", {
    member_id: shop1.users.sales2.memberId,
  });
  record(
    "G",
    "Cross-branch DELETE /api/admin/members blocked for Branch A admin (403)",
    cbDel.status === 403,
    cbDel.status === 403 ? "status=403" : fmtFail(cbDel.status, cbDel.text)
  );
  const cbTablePerm = await apiReq(
    adminFull1.cookieHeader,
    "PATCH",
    `/api/admin/staff/${shop1.users.sales2.memberId}/table-permission`,
    { product_table_access: "read_only" }
  );
  record(
    "G",
    "Cross-branch PATCH /api/admin/staff/[id]/table-permission blocked (403)",
    cbTablePerm.status === 403,
    cbTablePerm.status === 403 ? "status=403" : fmtFail(cbTablePerm.status, cbTablePerm.text)
  );

  // G7. bulk-price price-approval governance for adminRestr1 & subscription fail-closed for QA09/QA10
  if (serviceClient) {
    const { data: targetVar } = await serviceClient
      .from("design_variants")
      .select("id, retail_price, approval_status, approved_by, approved_at, submitted_price, submitted_by")
      .eq("shop_id", shop1.shopId)
      .eq("approval_status", "approved")
      .limit(1)
      .maybeSingle();

    if (targetVar) {
      const origRetail = Number(targetVar.retail_price);
      const bpRes = await apiReq(adminRestr1.cookieHeader, "PATCH", "/api/admin/inventory/bulk-price", {
        updates: [{ variant_id: targetVar.id, retail_price: origRetail + 777 }],
        reason: "Suite G governance test",
      });
      const { data: afterVar } = await serviceClient
        .from("design_variants")
        .select("retail_price, approval_status, submitted_price, approved_by")
        .eq("id", targetVar.id)
        .single();
      const bpJson = bpRes.json as { pending_approval_count?: number } | null;
      const routedPending =
        bpRes.status === 200 &&
        (bpJson?.pending_approval_count ?? 0) === 1 &&
        afterVar?.approval_status === "pending_approval" &&
        Number(afterVar?.retail_price) === origRetail &&
        Number(afterVar?.submitted_price) === origRetail + 777 &&
        afterVar?.approved_by === null;
      record(
        "G",
        "bulk-price routes restricted admin price edit to pending_approval",
        routedPending,
        `status=${bpRes.status}, approval=${afterVar?.approval_status}, liveRetail=${afterVar?.retail_price} (orig=${origRetail}), submitted=${afterVar?.submitted_price}`
      );
      // Restore variant back to original state
      await serviceClient
        .from("design_variants")
        .update({
          retail_price: targetVar.retail_price,
          approval_status: targetVar.approval_status,
          approved_by: targetVar.approved_by,
          approved_at: targetVar.approved_at,
          submitted_price: targetVar.submitted_price,
          submitted_by: targetVar.submitted_by,
        })
        .eq("id", targetVar.id);
    }

    const bp9 = await apiReq(owner9.cookieHeader, "POST", "/api/admin/inventory/bulk-price", {
      name: "Blocked Addon QA09",
      price: 100,
    });
    record(
      "G",
      "POST /api/admin/inventory/bulk-price fails closed for QA09 expired (402/403)",
      bp9.status === 402 || bp9.status === 403,
      bp9.status === 402 || bp9.status === 403 ? `status=${bp9.status}` : fmtFail(bp9.status, bp9.text)
    );
    const bp10 = await apiReq(owner10.cookieHeader, "POST", "/api/admin/inventory/bulk-price", {
      name: "Blocked Addon QA10",
      price: 100,
    });
    record(
      "G",
      "POST /api/admin/inventory/bulk-price fails closed for QA10 locked (402/403)",
      bp10.status === 402 || bp10.status === 403,
      bp10.status === 402 || bp10.status === 403 ? `status=${bp10.status}` : fmtFail(bp10.status, bp10.text)
    );
  } else {
    record("G", "service_role client available for Suite G7", false, "SUPABASE_SERVICE_ROLE_KEY missing");
  }

  // G8. Public QR route ignores corrupted auth cookie -> 200
  if (shop1.sampleIds.approvedShortToken) {
    const pubBadCk = await fetch(
      `${BASE_URL}/api/public/qr/${shop1.sampleIds.approvedShortToken}`,
      { headers: { Cookie: "sb-test-auth-token=base64-NOTJSON!!!" } }
    );
    record(
      "G",
      "Public GET /api/public/qr/[token] with corrupted cookie returns 200",
      pubBadCk.status === 200,
      `status=${pubBadCk.status}`
    );
  }

  // G9. Public receipt masks customer phone & email PII (must run live, zero skips)
  const receiptToken = shop1.sampleIds.sampleReceiptPublicToken;
  if (receiptToken) {
    const rRes = await fetch(`${BASE_URL}/api/public/receipts/${receiptToken}`);
    const rText = await rRes.text();
    const leaksFullPhone = rText.replace(/\D/g, "").includes("9840012345");
    const leaksFullEmail = rText.toLowerCase().includes("customer.pii@qa.varnam.local");
    const hasMaskedPhone = rText.includes("*") && rText.includes("2345");
    const hasMaskedEmail = !rText.includes("customer.pii@");
    record(
      "G",
      "Public GET /api/public/receipts/[token] masks customer phone & email PII",
      rRes.status === 200 && !leaksFullPhone && !leaksFullEmail && hasMaskedPhone && hasMaskedEmail,
      `status=${rRes.status}, leakedPhone=${leaksFullPhone}, leakedEmail=${leaksFullEmail}, maskedPhone=${hasMaskedPhone}`
    );
  } else {
    record(
      "G",
      "Public GET /api/public/receipts/[token] masks customer phone & email PII",
      false,
      "MISSING FIXTURE: sampleReceiptPublicToken not found in manifest"
    );
  }

  // G10. Direct PostgREST UPDATE shops.upi_id as adminFull1 blocked (030_drop_remaining_legacy_rls.sql)
  const { data: upiData, error: upiErr } = await adminFull1.client
    .from("shops")
    .update({ upi_id: "attacker@upi" })
    .eq("id", shop1.shopId)
    .select("id, upi_id");
  const upiBlocked = Boolean(upiErr) || (Array.isArray(upiData) && upiData.length === 0);
  record(
    "G",
    "Direct PostgREST UPDATE shops.upi_id denied for adminFull1",
    upiBlocked,
    upiErr ? `err(${upiErr.code ?? "?"})=${upiErr.message}` : `rows=${upiData?.length ?? 0}`
  );

  // G11. Direct PostgREST INSERT/UPDATE on invoices & qr_tags as sales1 blocked (42501)
  const { error: invInsErr } = await sales1.client.from("invoices").insert({
    shop_id: shop1.shopId,
    invoice_number: "FORGED-INV-001",
    invoice_type: "simple_receipt",
    subtotal: 1,
    discount_amount: 0,
    tax_amount: 0,
    grand_total: 1,
    status: "completed",
  });
  record(
    "G",
    "Direct PostgREST INSERT into invoices denied for sales1 (42501)",
    Boolean(invInsErr) && invInsErr?.code === "42501",
    invInsErr ? `err(${invInsErr.code ?? "?"})=${invInsErr.message}` : "ERROR: invoices insert succeeded!"
  );

  const { error: invUpdErr } = await sales1.client
    .from("invoices")
    .update({ status: "voided" })
    .eq("shop_id", shop1.shopId);
  record(
    "G",
    "Direct PostgREST UPDATE on invoices denied for sales1 (42501)",
    Boolean(invUpdErr) && invUpdErr?.code === "42501",
    invUpdErr ? `err(${invUpdErr.code ?? "?"})=${invUpdErr.message}` : "ERROR: invoices update succeeded!"
  );

  const { error: qrInsErr } = await sales1.client.from("qr_tags").insert({
    shop_id: shop1.shopId,
    seq_number: 99999,
    tag_code: "FORGED-99999",
    display_code: "FORGED-99999",
    short_token: "FRG999",
    batch_no: 99,
    status: "available",
  });
  record(
    "G",
    "Direct PostgREST INSERT into qr_tags denied for sales1 (42501)",
    Boolean(qrInsErr) && qrInsErr?.code === "42501",
    qrInsErr ? `err(${qrInsErr.code ?? "?"})=${qrInsErr.message}` : "ERROR: qr_tags insert succeeded!"
  );

  const { error: qrUpdErr } = await sales1.client
    .from("qr_tags")
    .update({ status: "retired" })
    .eq("shop_id", shop1.shopId);
  record(
    "G",
    "Direct PostgREST UPDATE on qr_tags denied for sales1 (42501)",
    Boolean(qrUpdErr) && qrUpdErr?.code === "42501",
    qrUpdErr ? `err(${qrUpdErr.code ?? "?"})=${qrUpdErr.message}` : "ERROR: qr_tags update succeeded!"
  );

  // G12. Security headers on GET /login
  const loginRes = await fetch(`${BASE_URL}/login`);
  const xfo = loginRes.headers.get("x-frame-options");
  const xcto = loginRes.headers.get("x-content-type-options");
  const rp = loginRes.headers.get("referrer-policy");
  const csp = loginRes.headers.get("content-security-policy");
  const headersOk =
    loginRes.status === 200 &&
    xfo?.toUpperCase() === "DENY" &&
    xcto?.toLowerCase() === "nosniff" &&
    Boolean(rp && rp.length > 0) &&
    Boolean(csp && csp.includes("frame-ancestors"));
  record(
    "G",
    "Security headers present on GET /login",
    headersOk,
    `status=${loginRes.status}, XFO=${xfo}, XCTO=${xcto}, RP=${rp}, CSP=${csp}`
  );

  // --- Suite H: Cash Manager Phase 1 (031_cash_manager_phase1.sql) ---
  const owner2 = await signInAs(shop2.users.owner1);
  const cash2 = await signInAs(shop2.users.cash1);

  // H1. Branch Admin cannot toggle allow_partial_payments -> 403 OWNER_ONLY_SETTING
  const h1 = await apiReq(adminFull1.cookieHeader, "PATCH", "/api/admin/settings", {
    allow_partial_payments: true,
  });
  record(
    "H",
    "H1: Branch Admin blocked toggling allow_partial_payments (403)",
    h1.status === 403,
    h1.status === 403 ? `status=403` : fmtFail(h1.status, h1.text)
  );

  // Ensure QA01 starts with allow_partial_payments = false and next_invoice_seq past seeded invoices
  let origInvoiceSeq = 1;
  if (serviceClient) {
    const { data: sCfg } = await serviceClient
      .from("shops")
      .select("next_invoice_seq")
      .eq("id", shop1.shopId)
      .single();
    origInvoiceSeq = Number(sCfg?.next_invoice_seq ?? 1);
    const { count: invCount } = await serviceClient
      .from("invoices")
      .select("id", { count: "exact", head: true })
      .eq("shop_id", shop1.shopId);
    const safeNextSeq = Math.max(origInvoiceSeq, (invCount ?? 0) + 1);
    await serviceClient
      .from("shops")
      .update({ allow_partial_payments: false, partial_payment_min_pct: 20, next_invoice_seq: safeNextSeq })
      .eq("id", shop1.shopId);
  }

  // H2. With allow_partial_payments = false, partial payment checkout -> 403 PARTIAL_PAYMENTS_DISABLED
  const dueIso = new Date(Date.now() + 7 * 86400000).toISOString();
  const h2 = await apiReq(cash1.cookieHeader, "POST", "/api/billing/checkout", {
    idempotency_key: `qa-h2-${Date.now()}`,
    customer_name: "Partial Test Disabled",
    customer_phone: "9876543210",
    due_at: dueIso,
    items: [{ description: "Suite H2 Service Item", qty: 1, unit_price: 1000, tax_rate: 5 }],
    payments: [{ method: "cash", amount: 300 }],
  });
  record(
    "H",
    "H2: Partial checkout blocked when allow_partial_payments=false (403)",
    h2.status === 403 && String(h2.text).includes("PARTIAL_PAYMENTS_DISABLED"),
    `status=${h2.status} body=${truncBody(h2.text, 120)}`
  );

  // H3. Owner enables allow_partial_payments = true; test missing phone/due_at -> 400; valid -> 200/201 partial
  const enablePartial = await apiReq(owner1.cookieHeader, "PATCH", "/api/admin/settings", {
    allow_partial_payments: true,
    partial_payment_min_pct: 20,
  });
  const h3NoPhone = await apiReq(cash1.cookieHeader, "POST", "/api/billing/checkout", {
    idempotency_key: `qa-h3-nophone-${Date.now()}`,
    customer_name: "Missing Phone",
    due_at: dueIso,
    items: [{ description: "Suite H3 Service Item", qty: 1, unit_price: 1000, tax_rate: 5 }],
    payments: [{ method: "cash", amount: 400 }],
  });
  const h3NoDue = await apiReq(cash1.cookieHeader, "POST", "/api/billing/checkout", {
    idempotency_key: `qa-h3-nodue-${Date.now()}`,
    customer_name: "Missing Due",
    customer_phone: "9876543210",
    items: [{ description: "Suite H3 Service Item", qty: 1, unit_price: 1000, tax_rate: 5 }],
    payments: [{ method: "cash", amount: 400 }],
  });
  record(
    "H",
    "H3a: Partial checkout rejects missing customer phone or due_at (400)",
    enablePartial.status === 200 && h3NoPhone.status === 400 && h3NoDue.status === 400,
    `enable=${enablePartial.status}, noPhone=${h3NoPhone.status}, noDue=${h3NoDue.status}`
  );

  const h3Ok = await apiReq(cash1.cookieHeader, "POST", "/api/billing/checkout", {
    idempotency_key: `qa-h3-ok-${Date.now()}`,
    customer_name: "Ananya Rao",
    customer_phone: "9876543210",
    customer_email: "ananya@example.com",
    due_at: dueIso,
    payment_note: "Advance paid in Suite H",
    items: [{ description: "Suite H3 Embroidery Service", qty: 1, unit_price: 1000, tax_rate: 5 }],
    payments: [{ method: "cash", amount: 400 }],
  });
  const h3Json = h3Ok.json as {
    invoice_id?: string;
    public_token?: string;
    grand_total?: number;
    amount_paid?: number;
    balance_due?: number;
    payment_status?: string;
  } | null;
  const h3InvoiceId = h3Json?.invoice_id;
  const h3PublicToken = h3Json?.public_token;
  const h3Balance = Number(h3Json?.balance_due ?? 0);
  const h3Grand = Number(h3Json?.grand_total ?? 0);
  const h3Paid = Number(h3Json?.amount_paid ?? 0);
  record(
    "H",
    "H3b: Valid partial checkout creates partial invoice with exact amounts",
    (h3Ok.status === 200 || h3Ok.status === 201) &&
      Boolean(h3InvoiceId) &&
      h3Json?.payment_status === "partial" &&
      Math.abs(h3Paid - 400) < 0.01 &&
      Math.abs(h3Balance - (h3Grand - 400)) < 0.01,
    `status=${h3Ok.status} payStatus=${h3Json?.payment_status} paid=${h3Paid} bal=${h3Balance} grand=${h3Grand}`
  );

  // H4. collect-balance: overpayment -> 400; cross-tenant (owner2/cash2) -> 403/404; valid settlement -> paid
  if (h3InvoiceId) {
    const h4Over = await apiReq(
      cash1.cookieHeader,
      "POST",
      `/api/billing/invoices/${h3InvoiceId}/collect-balance`,
      { payments: [{ method: "upi", amount: h3Balance + 100 }] }
    );
    const h4Cross = await apiReq(
      owner2.cookieHeader,
      "POST",
      `/api/billing/invoices/${h3InvoiceId}/collect-balance`,
      { payments: [{ method: "cash", amount: h3Balance }] }
    );
    const h4CrossCash = await apiReq(
      cash2.cookieHeader,
      "POST",
      `/api/billing/invoices/${h3InvoiceId}/collect-balance`,
      { payments: [{ method: "cash", amount: h3Balance }] }
    );
    record(
      "H",
      "H4a: collect-balance rejects overpayment (400) & cross-tenant (403/404)",
      h4Over.status === 400 &&
        (h4Cross.status === 403 || h4Cross.status === 404) &&
        (h4CrossCash.status === 403 || h4CrossCash.status === 404),
      `over=${h4Over.status}, owner2=${h4Cross.status}, cash2=${h4CrossCash.status}`
    );

    const h4Settle = await apiReq(
      cash1.cookieHeader,
      "POST",
      `/api/billing/invoices/${h3InvoiceId}/collect-balance`,
      { payments: [{ method: "upi", amount: h3Balance }], note: "Final settlement H4" }
    );
    const h4Json = h4Settle.json as {
      payment_status?: string;
      balance_due?: number;
      settled_at?: string | null;
    } | null;
    record(
      "H",
      "H4b: Valid collect-balance settles invoice to paid (balance=0, settled_at set)",
      h4Settle.status === 200 &&
        h4Json?.payment_status === "paid" &&
        Number(h4Json?.balance_due ?? -1) === 0 &&
        Boolean(h4Json?.settled_at),
      `status=${h4Settle.status} payStatus=${h4Json?.payment_status} bal=${h4Json?.balance_due} settledAt=${Boolean(h4Json?.settled_at)}`
    );
  } else {
    record("H", "H4: collect-balance tests (requires H3 invoice)", false, "H3 did not return invoice_id");
  }

  // H5. Direct PostgREST RPC collect_invoice_balance denied for anon and cash1
  const h5Anon = await fetch(`${SUPABASE_URL}/rest/v1/rpc/collect_invoice_balance`, {
    method: "POST",
    headers: { apikey: ANON_KEY, Authorization: `Bearer ${ANON_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      p_shop_id: shop1.shopId,
      p_branch_id: shop1.branchAId,
      p_invoice_id: h3InvoiceId ?? shop1.shopId,
      p_actor_user_id: shop1.users.cash1.userId,
      p_actor_name: "Cash 1",
      p_payments: [{ method: "cash", amount: 1 }],
      p_note: null,
      p_new_due_at: null,
    }),
  });
  const h5Cash = await fetch(`${SUPABASE_URL}/rest/v1/rpc/collect_invoice_balance`, {
    method: "POST",
    headers: { apikey: ANON_KEY, Authorization: `Bearer ${cash1.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      p_shop_id: shop1.shopId,
      p_branch_id: shop1.branchAId,
      p_invoice_id: h3InvoiceId ?? shop1.shopId,
      p_actor_user_id: shop1.users.cash1.userId,
      p_actor_name: "Cash 1",
      p_payments: [{ method: "cash", amount: 1 }],
      p_note: null,
      p_new_due_at: null,
    }),
  });
  const h5AnonTxt = await h5Anon.text();
  const h5CashTxt = await h5Cash.text();
  record(
    "H",
    "H5: Direct PostgREST RPC collect_invoice_balance denied for anon & cash1",
    (h5Anon.status === 401 || h5Anon.status === 403 || h5AnonTxt.includes("42501")) &&
      (h5Cash.status === 401 || h5Cash.status === 403 || h5CashTxt.includes("42501")),
    `anon=${h5Anon.status}, cash1=${h5Cash.status}`
  );

  // H6. Public receipt returns Phase 1 fields + payment_history while masking phone & email
  if (h3PublicToken) {
    const h6Res = await fetch(`${BASE_URL}/api/public/receipts/${h3PublicToken}`);
    const h6Text = await h6Res.text();
    let h6Json: {
      invoice?: Record<string, unknown>;
      items?: Array<Record<string, unknown>>;
      payment_history?: unknown[];
    } | null = null;
    try { h6Json = JSON.parse(h6Text); } catch {}
    const inv = h6Json?.invoice ?? {};
    const firstItem = h6Json?.items?.[0] ?? {};
    const leakedPhone = h6Text.includes("9876543210");
    const leakedEmail = h6Text.includes("ananya@example.com");
    const hasFields =
      "payment_status" in inv &&
      "amount_paid" in inv &&
      "balance_due" in inv &&
      "due_at" in inv &&
      Array.isArray(h6Json?.payment_history) &&
      h6Json!.payment_history!.length >= 2 &&
      "cgst_amount" in firstItem &&
      "sgst_amount" in firstItem;
    record(
      "H",
      "H6: Public receipt returns Phase 1 fields/history & masks phone/email",
      h6Res.status === 200 && hasFields && !leakedPhone && !leakedEmail,
      `status=${h6Res.status}, hasFields=${hasFields}, history=${h6Json?.payment_history?.length ?? 0}, leakedPhone=${leakedPhone}, leakedEmail=${leakedEmail}`
    );
  } else {
    record("H", "H6: Public receipt check (requires H3 public_token)", false, "H3 did not return public_token");
  }

  // H7. GSTR-1 HSN CSV export scoped strictly to QA01 for owner1, 403 for sales1 (fresh session since F7 revoked sales1's initial JWT)
  const freshSales1H = await signInAs(shop1.users.sales1);
  const todayStr = new Date().toISOString().slice(0, 10);
  const fromStr = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
  const h7Owner = await apiReq(
    owner1.cookieHeader,
    "GET",
    `/api/admin/finance/gstr1-export?from=${fromStr}&to=${todayStr}&type=hsn`
  );
  const h7Sales = await apiReq(
    freshSales1H.cookieHeader,
    "GET",
    `/api/admin/finance/gstr1-export?from=${fromStr}&to=${todayStr}&type=hsn`
  );
  const h7OwnerCsv = String(h7Owner.text || "");
  record(
    "H",
    "H7: GSTR-1 HSN CSV export works for owner1 (no QA02 leak) & 403 for sales1",
    h7Owner.status === 200 &&
      h7OwnerCsv.includes("HSN") &&
      !h7OwnerCsv.includes("QA02") &&
      h7Sales.status === 403,
    `owner1=${h7Owner.status}, hasHsnHeader=${h7OwnerCsv.includes("HSN")}, leakedQA02=${h7OwnerCsv.includes("QA02")}, sales1=${h7Sales.status}`
  );

  // Clean up Suite H fixture invoice & reset allow_partial_payments = false on QA01
  if (serviceClient) {
    if (h3InvoiceId) {
      await serviceClient.from("invoice_payments").delete().eq("invoice_id", h3InvoiceId);
      await serviceClient.from("invoice_items").delete().eq("invoice_id", h3InvoiceId);
      await serviceClient.from("invoices").delete().eq("id", h3InvoiceId);
    }
    await serviceClient
      .from("shops")
      .update({ allow_partial_payments: false })
      .eq("id", shop1.shopId);
  }

  // --- Suite I: Cash Manager Phase 2 (032_cash_manager_phase2.sql) ---
  // Fresh JWTs so earlier F7 revoke does not confuse 401 vs 403
  const sales1I = await signInAs(shop1.users.sales1);

  // Save QA01 next_invoice_seq & tagged available piece for I1/I2
  let i1EstId: string | null = null;
  let i2CancelEstId: string | null = null;
  let i2InvId: string | null = null;
  let i5ServiceId: string | null = null;
  let i7SupId: string | null = null;
  let i7BillId: string | null = null;
  let taggedPieceId: string | null = null;
  let taggedVariantId: string | null = null;
  let taggedOrigStatus: string | null = null;
  let seqBeforeI1 = 1;

  if (serviceClient) {
    const { data: sBefore } = await serviceClient
      .from("shops")
      .select("next_invoice_seq")
      .eq("id", shop1.shopId)
      .single();
    seqBeforeI1 = Number(sBefore?.next_invoice_seq ?? 1);

    const { data: pieceRow } = await serviceClient
      .from("dress_items")
      .select("id, variant_id, status, size_code, design_variants!inner(id, approval_status, retail_price)")
      .eq("shop_id", shop1.shopId)
      .eq("status", "available")
      .eq("design_variants.approval_status", "approved")
      .limit(1)
      .maybeSingle();
    if (pieceRow) {
      taggedPieceId = pieceRow.id as string;
      taggedVariantId = pieceRow.variant_id as string;
      taggedOrigStatus = pieceRow.status as string;
    }
  }

  // I1: cash1 creates Estimate/Alteration slip -> 201, EST-QA01-..., does NOT advance next_invoice_seq, leaves piece available
  const i1Res = await apiReq(cash1.cookieHeader, "POST", "/api/billing/estimates", {
    estimate_type: "alteration",
    customer_name: "Meera Nair",
    customer_phone: "9876501234",
    pickup_at: new Date(Date.now() + 2 * 86400000).toISOString(),
    notes: "Suite I1 test alteration",
    items: [
      {
        piece_id: taggedPieceId,
        variant_id: taggedVariantId,
        item_name: "Suite I1 Silk Saree",
        size: "M",
        qty: 1,
        unit_price: 1500,
        tax_rate: 5,
        alteration_note: "Falls & pico",
      },
    ],
  });
  const i1Json = i1Res.json as { estimate_id?: string; id?: string; estimate_number?: string; estimate?: { id?: string; estimate_number?: string } } | null;
  i1EstId = i1Json?.estimate_id ?? i1Json?.id ?? i1Json?.estimate?.id ?? null;
  const i1Num = i1Json?.estimate_number ?? i1Json?.estimate?.estimate_number ?? "";
  let seqAfterI1 = seqBeforeI1;
  let pieceStatusAfterI1 = "unknown";
  if (serviceClient) {
    const { data: sAfter } = await serviceClient.from("shops").select("next_invoice_seq").eq("id", shop1.shopId).single();
    seqAfterI1 = Number(sAfter?.next_invoice_seq ?? seqBeforeI1);
    if (taggedPieceId) {
      const { data: pAfter } = await serviceClient.from("dress_items").select("status").eq("id", taggedPieceId).single();
      pieceStatusAfterI1 = String(pAfter?.status ?? "unknown");
    }
  }
  record(
    "I",
    "I1: Estimate slip assigns EST-QA01-*, leaves next_invoice_seq & dress_item available",
    i1Res.status === 201 &&
      Boolean(i1EstId) &&
      i1Num.startsWith("EST-QA01-") &&
      seqAfterI1 === seqBeforeI1 &&
      (!taggedPieceId || pieceStatusAfterI1 === "available"),
    `status=${i1Res.status} estNo=${i1Num} seq=${seqBeforeI1}->${seqAfterI1} piece=${pieceStatusAfterI1}`
  );

  // I2: Cross-tenant convert, convert once, duplicate convert, cancel converted (blocked), cancel open (200)
  if (i1EstId) {
    const i2Cross = await apiReq(cash2.cookieHeader, "POST", `/api/billing/estimates/${i1EstId}/convert`, {
      payment_mode: "cash",
      payments: [{ method: "cash", amount: 99999 }],
    });
    let estGrand = 1500;
    if (serviceClient) {
      const { data: eRow } = await serviceClient.from("estimates").select("grand_total").eq("id", i1EstId).single();
      estGrand = Number(eRow?.grand_total ?? estGrand);
    }
    const i2Ok = await apiReq(cash1.cookieHeader, "POST", `/api/billing/estimates/${i1EstId}/convert`, {
      payment_mode: "cash",
      payments: [{ method: "cash", amount: estGrand }],
    });
    const i2Json = i2Ok.json as { invoice_id?: string; invoice?: { invoice_id?: string; id?: string } } | null;
    i2InvId = i2Json?.invoice_id ?? i2Json?.invoice?.invoice_id ?? i2Json?.invoice?.id ?? null;
    const i2Dup = await apiReq(cash1.cookieHeader, "POST", `/api/billing/estimates/${i1EstId}/convert`, {
      payment_mode: "cash",
      payments: [{ method: "cash", amount: estGrand }],
    });
    const i2CancelConverted = await apiReq(cash1.cookieHeader, "PATCH", `/api/billing/estimates/${i1EstId}/cancel`);

    // Create a second open estimate (no tagged piece needed) and cancel it cleanly
    const i2Open = await apiReq(cash1.cookieHeader, "POST", "/api/billing/estimates", {
      estimate_type: "estimate",
      customer_name: "Cancel Me",
      customer_phone: "9876501235",
      notes: "Suite I2 cancel test",
      items: [{ item_name: "Alteration Only", qty: 1, unit_price: 250, tax_rate: 5 }],
    });
    i2CancelEstId = (i2Open.json as { estimate?: { id?: string }; id?: string } | null)?.estimate?.id ?? (i2Open.json as { id?: string } | null)?.id ?? null;
    const i2CancelOk = i2CancelEstId
      ? await apiReq(cash1.cookieHeader, "PATCH", `/api/billing/estimates/${i2CancelEstId}/cancel`)
      : { status: 0, json: null };
    const cancelledStatus = String((i2CancelOk.json as { estimate?: { status?: string } } | null)?.estimate?.status ?? "");

    record(
      "I",
      "I2: Estimate convert blocks cross-tenant, converts once, blocks dup/cancel-converted, cancels open",
      (i2Cross.status === 403 || i2Cross.status === 404) &&
        (i2Ok.status === 200 || i2Ok.status === 201) &&
        (i2Dup.status === 400 || i2Dup.status === 409) &&
        (i2CancelConverted.status === 400 || i2CancelConverted.status === 409) &&
        i2CancelOk.status === 200 &&
        cancelledStatus === "cancelled",
      `cross=${i2Cross.status} ok=${i2Ok.status} dup=${i2Dup.status} cancelConv=${i2CancelConverted.status} cancelOpen=${i2CancelOk.status}(${cancelledStatus})`
    );
  } else {
    record("I", "I2: Estimate convert tests (requires I1 estimate)", false, "I1 did not return estimate id");
  }

  // I3: Cash drawer entries + cash_in + expectedCashInHand + wrong/valid PIN gate + owner-only setting
  const i3Float = await apiReq(cash1.cookieHeader, "POST", "/api/billing/drawer", {
    entry_type: "opening_float",
    category: "Opening Float",
    amount: 2000,
    note: "Suite I3 float",
  });
  const i3CashIn = await apiReq(cash1.cookieHeader, "POST", "/api/billing/drawer", {
    entry_type: "cash_in",
    category: "Change Top-Up",
    amount: 500,
    note: "Suite I3 cash in",
  });
  const i3Out = await apiReq(cash1.cookieHeader, "POST", "/api/billing/drawer", {
    entry_type: "cash_out",
    category: "Petty Expense",
    amount: 300,
    note: "Suite I3 tea",
  });
  const i3Drop = await apiReq(cash1.cookieHeader, "POST", "/api/billing/drawer", {
    entry_type: "owner_drop",
    category: "Safe Drop",
    amount: 1000,
    note: "Suite I3 drop",
  });
  const i3Get = await apiReq(cash1.cookieHeader, "GET", "/api/billing/drawer");
  const i3GetJson = i3Get.json as { summary?: { openingFloat?: number; cashOut?: number; ownerDrops?: number; expectedCashInHand?: number; cashCollected?: number; cashIn?: number; cashRefunds?: number } } | null;
  const s = i3GetJson?.summary;
  const mathOk = Boolean(
    s &&
    Math.abs((s.expectedCashInHand ?? -999999) - ((s.openingFloat ?? 0) + (s.cashCollected ?? 0) + (s.cashIn ?? 0) - (s.cashRefunds ?? 0) - (s.cashOut ?? 0) - (s.ownerDrops ?? 0))) < 0.01
  );
  const i3NoPin = await apiReq(cash1.cookieHeader, "POST", "/api/billing/drawer", {
    entry_type: "cash_out",
    category: "Vendor Courier",
    amount: 1500,
    note: "Suite I3 over cap no pin",
  });
  let origPinHash: string | null = null;
  const testPin = "4829";
  if (serviceClient) {
    const { data: pRow } = await serviceClient.from("shops").select("staff_pin_hash").eq("id", shop1.shopId).single();
    origPinHash = (pRow?.staff_pin_hash as string | null) ?? null;
    const { hashStaffPin } = await import("../src/lib/qr-tokens");
    await serviceClient.from("shops").update({ staff_pin_hash: hashStaffPin(testPin), max_cash_out_without_pin: 1000 }).eq("id", shop1.shopId);
  }
  const i3WrongPin = await apiReq(cash1.cookieHeader, "POST", "/api/billing/drawer", {
    entry_type: "cash_out",
    category: "Vendor Courier",
    amount: 1500,
    note: "Suite I3 over cap wrong pin",
    owner_pin: "0000",
  });
  const i3WithPin = await apiReq(cash1.cookieHeader, "POST", "/api/billing/drawer", {
    entry_type: "cash_out",
    category: "Vendor Courier",
    amount: 1500,
    note: "Suite I3 over cap with pin",
    owner_pin: testPin,
  });
  if (serviceClient) {
    await serviceClient.from("shops").update({ staff_pin_hash: origPinHash }).eq("id", shop1.shopId);
  }
  const i3AdminCap = await apiReq(adminFull1.cookieHeader, "PATCH", "/api/admin/settings", {
    max_cash_out_without_pin: 5000,
  });
  record(
    "I",
    "I3: Cash drawer math, >cap PIN gate (no/wrong=403, valid=201), owner-only cap (403)",
    i3Float.status === 201 &&
      i3CashIn.status === 201 &&
      i3Out.status === 201 &&
      i3Drop.status === 201 &&
      i3Get.status === 200 &&
      mathOk &&
      i3NoPin.status === 403 &&
      i3WrongPin.status === 403 &&
      i3WithPin.status === 201 &&
      i3AdminCap.status === 403,
    `float=${i3Float.status} in=${i3CashIn.status} out=${i3Out.status} drop=${i3Drop.status} mathOk=${mathOk} noPin=${i3NoPin.status} wrongPin=${i3WrongPin.status} withPin=${i3WithPin.status} adminCap=${i3AdminCap.status}`
  );

  // I4: Day Book CSV export & tenant isolation; sales1 -> 403
  const i4Csv = await apiReq(cash1.cookieHeader, "GET", "/api/billing/drawer?format=csv");
  const i4Sales = await apiReq(sales1I.cookieHeader, "GET", "/api/billing/drawer");
  const i4CsvText = String(i4Csv.text || "");
  const i4LeakedQA02 = i4CsvText.includes(shop2.shopId) || i4CsvText.includes("QA02");
  record(
    "I",
    "I4: Day Book CSV export returns QA01-only CSV for cash1 & 403 for sales1",
    i4Csv.status === 200 && i4CsvText.includes("Timestamp,Type,Category") && !i4LeakedQA02 && i4Sales.status === 403,
    `csv=${i4Csv.status} hasHeader=${i4CsvText.includes("Timestamp,Type,Category")} leakedQA02=${i4LeakedQA02} sales1=${i4Sales.status}`
  );

  // I5: Quick Counter Service Items (/api/billing/services)
  const i5SalesPost = await apiReq(sales1I.cookieHeader, "POST", "/api/billing/services", { name: "Blocked", default_price: 50 });
  const i5CashPost = await apiReq(cash1.cookieHeader, "POST", "/api/billing/services", { name: "Blocked", default_price: 50 });
  const i5OwnerPost = await apiReq(owner1.cookieHeader, "POST", "/api/billing/services", {
    name: `Falls & Pico I5 ${Date.now()}`,
    default_price: 150,
    hsn_code: "998822",
    gst_rate: 5,
  });
  i5ServiceId = (i5OwnerPost.json as { service?: { id?: string } } | null)?.service?.id ?? null;
  const i5CashGet = await apiReq(cash1.cookieHeader, "GET", "/api/billing/services");
  const i5CashText = String(i5CashGet.text || "");
  const i5LeakedQA02 = i5CashText.includes(shop2.shopId);
  const i5SeesOwn = Boolean(i5ServiceId && i5CashText.includes(i5ServiceId));
  record(
    "I",
    "I5: Quick Counter Services blocks sales1/cash1 POST (403), owner POST (201), cash1 GET tenant-scoped",
    i5SalesPost.status === 403 &&
      i5CashPost.status === 403 &&
      i5OwnerPost.status === 201 &&
      i5CashGet.status === 200 &&
      i5SeesOwn &&
      !i5LeakedQA02,
    `salesPost=${i5SalesPost.status} cashPost=${i5CashPost.status} ownerPost=${i5OwnerPost.status} cashGet=${i5CashGet.status} seesOwn=${i5SeesOwn} leaked=${i5LeakedQA02}`
  );

  // I6: Suppliers & Purchases cost-wall RBAC; direct PostgREST denied on all 3 tables
  const i6SalesSup = await apiReq(sales1I.cookieHeader, "GET", "/api/admin/suppliers");
  const i6CashSup = await apiReq(cash1.cookieHeader, "POST", "/api/admin/suppliers", { name: "Blocked Sup" });
  const i6SalesPur = await apiReq(sales1I.cookieHeader, "GET", "/api/admin/purchases");
  const i6CashPur = await apiReq(cash1.cookieHeader, "POST", "/api/admin/purchases", { bill_number: "X" });
  let i6PgAllBlocked = true;
  const i6PgSummary: string[] = [];
  for (const tbl of ["suppliers", "purchase_bills", "supplier_payments"]) {
    const aR = await fetch(`${SUPABASE_URL}/rest/v1/${tbl}?select=id`, { headers: { apikey: ANON_KEY, Authorization: `Bearer ${ANON_KEY}` } });
    const sR = await fetch(`${SUPABASE_URL}/rest/v1/${tbl}?select=id`, { headers: { apikey: ANON_KEY, Authorization: `Bearer ${sales1I.token}` } });
    const cR = await fetch(`${SUPABASE_URL}/rest/v1/${tbl}?select=id`, { headers: { apikey: ANON_KEY, Authorization: `Bearer ${cash1.token}` } });
    const ok = [aR.status, sR.status, cR.status].every((st) => st === 401 || st === 403);
    if (!ok) i6PgAllBlocked = false;
    i6PgSummary.push(`${tbl}:${aR.status}/${sR.status}/${cR.status}`);
  }
  record(
    "I",
    "I6: Suppliers/Purchases blocked for sales1/cash1 (403) & direct PostgREST denied (401/403)",
    i6SalesSup.status === 403 &&
      i6CashSup.status === 403 &&
      i6SalesPur.status === 403 &&
      i6CashPur.status === 403 &&
      i6PgAllBlocked,
    `api=${i6SalesSup.status}/${i6CashSup.status}/${i6SalesPur.status}/${i6CashPur.status} pg=[${i6PgSummary.join(", ")}]`
  );

  // I7: owner1 Supplier + Purchase Bill (50k, 20k paid -> 30k partial), dup bill rejected, owner2 blocked, overpay 400, settle 30k
  const i7Sup = await apiReq(owner1.cookieHeader, "POST", "/api/admin/suppliers", {
    name: `Suite I7 Looms ${Date.now()}`,
    city: "Surat",
  });
  i7SupId = (i7Sup.json as { supplier?: { id?: string } } | null)?.supplier?.id ?? null;
  if (i7SupId) {
    const todayIsoDate = new Date().toISOString().slice(0, 10);
    const billNo = `PB-I7-${Date.now()}`;
    const i7Bill = await apiReq(owner1.cookieHeader, "POST", "/api/admin/purchases", {
      supplier_id: i7SupId,
      bill_number: billNo,
      bill_date: todayIsoDate,
      due_date: todayIsoDate,
      subtotal: 47619.05,
      tax_amount: 2380.95,
      grand_total: 50000,
      initial_paid: 20000,
      initial_method: "bank_transfer",
    });
    const i7DupBill = await apiReq(owner1.cookieHeader, "POST", "/api/admin/purchases", {
      supplier_id: i7SupId,
      bill_number: billNo,
      bill_date: todayIsoDate,
      due_date: todayIsoDate,
      subtotal: 1000,
      tax_amount: 50,
      grand_total: 1050,
      initial_paid: 0,
    });
    const i7BillJson = i7Bill.json as { id?: string; bill_id?: string; balance_due?: number; payment_status?: string; bill?: { id?: string; balance_due?: number; payment_status?: string } } | null;
    i7BillId = i7BillJson?.bill_id ?? i7BillJson?.id ?? i7BillJson?.bill?.id ?? null;
    const initBal = Number(i7BillJson?.balance_due ?? i7BillJson?.bill?.balance_due ?? -1);
    const initStatus = String(i7BillJson?.payment_status ?? i7BillJson?.bill?.payment_status ?? "");

    const i7CrossPay = i7BillId
      ? await apiReq(owner2.cookieHeader, "POST", `/api/admin/purchases/${i7BillId}/pay`, { amount: 1000, method: "cash" })
      : { status: 0 };
    const i7OverPay = i7BillId
      ? await apiReq(owner1.cookieHeader, "POST", `/api/admin/purchases/${i7BillId}/pay`, { amount: 35000, method: "bank_transfer" })
      : { status: 0 };
    const i7Settle = i7BillId
      ? await apiReq(owner1.cookieHeader, "POST", `/api/admin/purchases/${i7BillId}/pay`, { amount: 30000, method: "bank_transfer", note: "Final settlement" })
      : { status: 0, json: null };
    const sJson = i7Settle.json as {
      balance_due?: number;
      payment_status?: string;
      bill?: { balance_due?: number; payment_status?: string };
      result?: { balance_due?: number; payment_status?: string; bill?: { balance_due?: number; payment_status?: string } };
    } | null;
    const finalBal = Number(sJson?.result?.bill?.balance_due ?? sJson?.result?.balance_due ?? sJson?.balance_due ?? sJson?.bill?.balance_due ?? -1);
    const finalStatus = String(sJson?.result?.bill?.payment_status ?? sJson?.result?.payment_status ?? sJson?.payment_status ?? sJson?.bill?.payment_status ?? "");
    record(
      "I",
      "I7: Purchase Bill partial (30k due), dup bill rejected, cross-tenant blocked, overpay 400, settle paid/0",
      (i7Bill.status === 200 || i7Bill.status === 201) &&
        initStatus === "partial" &&
        Math.abs(initBal - 30000) < 0.01 &&
        (i7DupBill.status === 400 || i7DupBill.status === 409) &&
        (i7CrossPay.status === 403 || i7CrossPay.status === 404) &&
        i7OverPay.status === 400 &&
        i7Settle.status === 200 &&
        finalStatus === "paid" &&
        finalBal === 0,
      `bill=${i7Bill.status}(${initStatus}/${initBal}) dup=${i7DupBill.status} cross=${i7CrossPay.status} over=${i7OverPay.status} settle=${i7Settle.status}(${finalStatus}/${finalBal})`
    );
  } else {
    record("I", "I7: Supplier + Purchase Bill flow", false, fmtFail(i7Sup.status, i7Sup.text));
  }

  // I8: Low-stock alerts scoped to QA01 for owner1, 403 for sales1
  const i8Owner = await apiReq(owner1.cookieHeader, "GET", "/api/admin/inventory/low-stock");
  const i8Sales = await apiReq(sales1I.cookieHeader, "GET", "/api/admin/inventory/low-stock");
  const leakedQA02InLowStock = String(i8Owner.text || "").includes(shop2.shopId);
  record(
    "I",
    "I8: GET /api/admin/inventory/low-stock returns QA01-only for owner1 & 403 for sales1",
    i8Owner.status === 200 && !leakedQA02InLowStock && i8Sales.status === 403,
    `owner1=${i8Owner.status} leakedQA02=${leakedQA02InLowStock} sales1=${i8Sales.status}`
  );

  // I9: Direct PostgREST DML on all 7 Phase 2 tables & all 6 Phase 2 RPCs blocked for anon & authenticated
  const phase2Tables = [
    "estimates",
    "estimate_items",
    "cash_drawer_entries",
    "shop_service_items",
    "suppliers",
    "purchase_bills",
    "supplier_payments",
  ];
  let allDmlBlocked = true;
  const dmlSummary: string[] = [];
  for (const tbl of phase2Tables) {
    const aR = await fetch(`${SUPABASE_URL}/rest/v1/${tbl}`, {
      method: "POST",
      headers: { apikey: ANON_KEY, Authorization: `Bearer ${ANON_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ shop_id: shop1.shopId }),
    });
    const uR = await fetch(`${SUPABASE_URL}/rest/v1/${tbl}`, {
      method: "POST",
      headers: { apikey: ANON_KEY, Authorization: `Bearer ${cash1.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ shop_id: shop1.shopId }),
    });
    const aOk = aR.status === 401 || aR.status === 403 || (await aR.text()).includes("42501");
    const uOk = uR.status === 401 || uR.status === 403 || (await uR.text()).includes("42501");
    if (!aOk || !uOk) allDmlBlocked = false;
    dmlSummary.push(`${tbl}:${aR.status}/${uR.status}`);
  }
  const phase2Rpcs: Array<[string, Record<string, unknown>]> = [
    ["create_estimate_slip", { p_shop_id: shop1.shopId, p_branch_id: shop1.branchAId, p_payload: {}, p_actor_id: shop1.users.cash1.userId, p_actor_name: "c" }],
    ["convert_estimate_to_invoice", { p_shop_id: shop1.shopId, p_estimate_id: shop1.shopId, p_payload: {}, p_actor_id: shop1.users.cash1.userId }],
    ["cancel_estimate_slip", { p_shop_id: shop1.shopId, p_branch_id: shop1.branchAId, p_estimate_id: shop1.shopId, p_actor_id: shop1.users.cash1.userId, p_role: "billing_manager" }],
    ["record_cash_drawer_entry", { p_shop_id: shop1.shopId, p_branch_id: shop1.branchAId, p_entry_type: "cash_in", p_category: "x", p_amount: 1, p_note: "x", p_pin_verified: false, p_actor_id: shop1.users.cash1.userId, p_actor_name: "c" }],
    ["create_purchase_bill", { p_shop_id: shop1.shopId, p_branch_id: shop1.branchAId, p_supplier_id: shop1.shopId, p_bill_number: "B1", p_bill_date: "2026-12-24", p_due_date: null, p_subtotal: 1, p_tax_amount: 0, p_grand_total: 1, p_initial_paid: 0, p_initial_method: null, p_initial_ref: null, p_notes: null, p_actor_id: shop1.users.cash1.userId, p_actor_name: "c" }],
    ["record_supplier_payment", { p_shop_id: shop1.shopId, p_purchase_bill_id: shop1.shopId, p_amount: 1, p_method: "cash", p_reference_no: null, p_note: null, p_actor_id: shop1.users.cash1.userId, p_actor_name: "c" }],
  ];
  let allRpcsBlocked = true;
  const rpcSummary: string[] = [];
  for (const [fn, args] of phase2Rpcs) {
    const aRes = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
      method: "POST",
      headers: { apikey: ANON_KEY, Authorization: `Bearer ${ANON_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify(args),
    });
    const cRes = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
      method: "POST",
      headers: { apikey: ANON_KEY, Authorization: `Bearer ${cash1.token}`, "Content-Type": "application/json" },
      body: JSON.stringify(args),
    });
    const aOk = aRes.status === 401 || aRes.status === 403 || (await aRes.text()).includes("42501");
    const cOk = cRes.status === 401 || cRes.status === 403 || (await cRes.text()).includes("42501");
    if (!aOk || !cOk) allRpcsBlocked = false;
    rpcSummary.push(`${fn}:${aRes.status}/${cRes.status}`);
  }
  record(
    "I",
    "I9: Direct PostgREST INSERT (7 tables) & RPCs (6 fns) blocked for anon & cash1",
    allDmlBlocked && allRpcsBlocked,
    `dml=[${dmlSummary.join(", ")}] rpc=[${rpcSummary.join(", ")}]`
  );

  // Clean up Suite I test fixtures
  if (serviceClient) {
    if (i2InvId) {
      await serviceClient.from("invoice_payments").delete().eq("invoice_id", i2InvId);
      await serviceClient.from("invoice_items").delete().eq("invoice_id", i2InvId);
      await serviceClient.from("invoices").delete().eq("id", i2InvId);
    }
    if (i1EstId) {
      await serviceClient.from("estimate_items").delete().eq("estimate_id", i1EstId);
      await serviceClient.from("estimates").delete().eq("id", i1EstId);
    }
    if (i2CancelEstId) {
      await serviceClient.from("estimate_items").delete().eq("estimate_id", i2CancelEstId);
      await serviceClient.from("estimates").delete().eq("id", i2CancelEstId);
    }
    if (i5ServiceId) {
      await serviceClient.from("shop_service_items").delete().eq("id", i5ServiceId);
    }
    if (taggedPieceId && taggedOrigStatus) {
      await serviceClient.from("dress_items").update({ status: taggedOrigStatus }).eq("id", taggedPieceId);
    }
    if (i7BillId) {
      await serviceClient.from("supplier_payments").delete().eq("purchase_bill_id", i7BillId);
      await serviceClient.from("purchase_bills").delete().eq("id", i7BillId);
    }
    if (i7SupId) {
      await serviceClient.from("suppliers").delete().eq("id", i7SupId);
    }
    await serviceClient.from("cash_drawer_entries").delete().eq("shop_id", shop1.shopId).like("note", "Suite I3%");
  }

  // --- Suite J: Per-User App Lock & Passkey Guardrails (033_app_lock.sql) ---
  // J1: Unauthenticated access blocked (401)
  const j1Get = await apiReq("", "GET", "/api/auth/app-lock");
  const j1Patch = await apiReq("", "PATCH", "/api/auth/app-lock", { lock_enabled: true });
  const j1Verify = await apiReq("", "POST", "/api/auth/app-lock/verify-pin", { pin: "1234" });
  record(
    "J",
    "J1: Unauthenticated GET/PATCH /api/auth/app-lock & verify-pin return 401",
    j1Get.status === 401 && j1Patch.status === 401 && j1Verify.status === 401,
    `get=${j1Get.status} patch=${j1Patch.status} verify=${j1Verify.status}`
  );

  // J2: Direct PostgREST lockdown on user_app_locks (anon & owner1 denied)
  const j2AnonGet = await fetch(`${SUPABASE_URL}/rest/v1/user_app_locks?select=user_id`, {
    headers: { apikey: ANON_KEY, Authorization: `Bearer ${ANON_KEY}` },
  });
  const j2OwnerGet = await fetch(`${SUPABASE_URL}/rest/v1/user_app_locks?select=user_id`, {
    headers: { apikey: ANON_KEY, Authorization: `Bearer ${owner1.token}` },
  });
  const j2OwnerIns = await fetch(`${SUPABASE_URL}/rest/v1/user_app_locks`, {
    method: "POST",
    headers: { apikey: ANON_KEY, Authorization: `Bearer ${owner1.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ user_id: shop1.users.owner1.userId, lock_enabled: true }),
  });
  const j2OwnerUpd = await fetch(`${SUPABASE_URL}/rest/v1/user_app_locks?user_id=eq.${shop1.users.owner1.userId}`, {
    method: "PATCH",
    headers: { apikey: ANON_KEY, Authorization: `Bearer ${owner1.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ failed_attempts: 0 }),
  });
  record(
    "J",
    "J2: Direct PostgREST GET/INSERT/UPDATE on user_app_locks denied for anon & owner1",
    [j2AnonGet.status, j2OwnerGet.status, j2OwnerIns.status, j2OwnerUpd.status].every((st) => st === 401 || st === 403),
    `anonGet=${j2AnonGet.status} ownerGet=${j2OwnerGet.status} ownerIns=${j2OwnerIns.status} ownerUpd=${j2OwnerUpd.status}`
  );

  // Save owner1 shop staff_pin_hash for J6 independence check
  let shopPinHashBeforeJ = "";
  if (serviceClient) {
    await serviceClient.from("user_app_locks").delete().in("user_id", [shop1.users.owner1.userId, shop2.users.owner1.userId]);
    const { data: sPinRow } = await serviceClient.from("shops").select("staff_pin_hash").eq("id", shop1.shopId).single();
    shopPinHashBeforeJ = String(sPinRow?.staff_pin_hash ?? "");
  }

  // J3: PIN setup & zero hash leakage
  const j3Set = await apiReq(owner1.cookieHeader, "PATCH", "/api/auth/app-lock", {
    lock_enabled: true,
    lock_method: "biometric_or_pin",
    idle_timeout_seconds: 180,
    lock_on_background: true,
    new_pin: "2580",
  });
  const j3Get = await apiReq(owner1.cookieHeader, "GET", "/api/auth/app-lock");
  const j3Body = String(j3Get.text || "");
  const j3Json = j3Get.json as { lock_enabled?: boolean; has_pin?: boolean } | null;
  record(
    "J",
    "J3: owner1 enables App Lock with PIN 2580; GET returns has_pin=true & leaks zero pin_hash/raw PIN",
    j3Set.status === 200 &&
      j3Get.status === 200 &&
      j3Json?.lock_enabled === true &&
      j3Json?.has_pin === true &&
      !j3Body.includes("pin_hash") &&
      !j3Body.includes("2580"),
    `set=${j3Set.status} get=${j3Get.status} enabled=${j3Json?.lock_enabled} hasPin=${j3Json?.has_pin} leakedHash=${j3Body.includes("pin_hash")} leakedPin=${j3Body.includes("2580")}`
  );

  // J4: Cross-user isolation (owner2 cannot see owner1's lock state)
  const j4Owner2 = await apiReq(owner2.cookieHeader, "GET", "/api/auth/app-lock");
  const j4Json = j4Owner2.json as { lock_enabled?: boolean; has_pin?: boolean } | null;
  record(
    "J",
    "J4: Cross-user isolation — owner2 sees independent disabled/no-PIN state",
    j4Owner2.status === 200 && j4Json?.lock_enabled === false && j4Json?.has_pin === false,
    `owner2=${j4Owner2.status} enabled=${j4Json?.lock_enabled} hasPin=${j4Json?.has_pin}`
  );

  // J5: PIN verify & 5-attempt brute-force lockout (4x 401 -> 5th 429 force_signout:true)
  const j5ValidFirst = await apiReq(owner1.cookieHeader, "POST", "/api/auth/app-lock/verify-pin", { pin: "2580" });
  const j5Fails: Array<{ status: number; rem?: number; force?: boolean }> = [];
  for (let i = 0; i < 5; i++) {
    const r = await apiReq(owner1.cookieHeader, "POST", "/api/auth/app-lock/verify-pin", { pin: "9999" });
    const rj = r.json as { remaining_attempts?: number; force_signout?: boolean } | null;
    j5Fails.push({ status: r.status, rem: rj?.remaining_attempts, force: rj?.force_signout });
  }
  const first4Ok =
    j5Fails[0]?.status === 401 && j5Fails[0]?.rem === 4 &&
    j5Fails[1]?.status === 401 && j5Fails[1]?.rem === 3 &&
    j5Fails[2]?.status === 401 && j5Fails[2]?.rem === 2 &&
    j5Fails[3]?.status === 401 && j5Fails[3]?.rem === 1;
  const fifthOk = j5Fails[4]?.status === 429 && j5Fails[4]?.force === true;
  record(
    "J",
    "J5: Valid PIN unlocks (200); 4 wrong PINs decrement 4->1 (401); 5th triggers 429 force_signout=true",
    j5ValidFirst.status === 200 && first4Ok && fifthOk,
    `valid=${j5ValidFirst.status} fails=${j5Fails.map((f) => `${f.status}(r=${f.rem},fs=${Boolean(f.force)})`).join(",")}`
  );

  // J6: Shop override PIN independence (shops.staff_pin_hash unchanged)
  let shopPinHashAfterJ = "";
  if (serviceClient) {
    const { data: sPinAfter } = await serviceClient.from("shops").select("staff_pin_hash").eq("id", shop1.shopId).single();
    shopPinHashAfterJ = String(sPinAfter?.staff_pin_hash ?? "");
    // Clean up Suite J test rows
    await serviceClient.from("user_app_locks").delete().in("user_id", [shop1.users.owner1.userId, shop2.users.owner1.userId]);
  }
  record(
    "J",
    "J6: Updating user_app_locks PIN never modifies shops.staff_pin_hash",
    shopPinHashBeforeJ === shopPinHashAfterJ,
    `unchanged=${shopPinHashBeforeJ === shopPinHashAfterJ}`
  );

  // --- Suite K: Internal Cross-Account & Privilege Escalation Authorization Suite ---
  const sales1K = await signInAs(shop1.users.sales1);

  // K1: Horizontal cross-account parameter tampering (owner1 injecting QA02 shop_id/user_id/resource IDs)
  const k1Vault = shop2.sampleIds.vaultFileId
    ? await apiReq(owner1.cookieHeader, "GET", `/api/admin/vault/${shop2.sampleIds.vaultFileId}/download?shop_id=${shop2.shopId}`)
    : { status: 404, text: "" };
  const k1Item = shop2.sampleIds.itemId
    ? await apiReq(owner1.cookieHeader, "PATCH", `/api/intake/products-table/${shop2.sampleIds.itemId}?shop_id=${shop2.shopId}`, { retail_price: 1 })
    : { status: 404, text: "" };
  const k1Reset = await apiReq(owner1.cookieHeader, "POST", `/api/admin/staff/${shop2.users.sales1.memberId}/reset-password`, {
    shop_id: shop2.shopId,
    temp_password: "TempPassword123!",
  });
  const k1Body = `${k1Vault.text || ""}${k1Item.text || ""}${k1Reset.text || ""}`;
  const k1Leaked = k1Body.includes(shop2.shopId) || k1Body.includes(shop2.users.owner1.userId) || k1Body.includes("QA02");
  record(
    "K",
    "K1: owner1 injecting QA02 shop_id/resource IDs rejected (403/404) with zero QA02 leakage",
    [k1Vault.status, k1Item.status, k1Reset.status].every((st) => st === 403 || st === 404) && !k1Leaked,
    `vault=${k1Vault.status} item=${k1Item.status} reset=${k1Reset.status} leakedQA02=${k1Leaked}`
  );

  // K2: Same-shop cross-branch boundary check (Branch A adminFull1 injecting branchBId)
  const k2Dues = await apiReq(adminFull1.cookieHeader, "GET", `/api/billing/dues?branch_id=${shop1.branchBId}`);
  const k2Drawer = await apiReq(adminFull1.cookieHeader, "GET", `/api/billing/drawer?branch_id=${shop1.branchBId}`);
  const k2ResetB = await apiReq(adminFull1.cookieHeader, "POST", `/api/admin/staff/${shop1.users.sales2.memberId}/reset-password`, {
    temp_password: "TempPassword123!",
    branch_id: shop1.branchBId,
  });
  record(
    "K",
    "K2: Same-shop Branch A admin blocked from targeting Branch B via branch_id/memberId (403)",
    [k2Dues.status, k2Drawer.status, k2ResetB.status].every((st) => st === 403 || st === 404),
    `dues=${k2Dues.status} drawer=${k2Drawer.status} resetB=${k2ResetB.status}`
  );

  // K3: Personal account & App Lock isolation (owner2 passing user_id=owner1.userId)
  if (serviceClient) {
    await serviceClient.from("user_app_locks").delete().in("user_id", [shop1.users.owner1.userId, shop2.users.owner1.userId]);
  }
  await apiReq(owner1.cookieHeader, "PATCH", "/api/auth/app-lock", {
    lock_enabled: true,
    lock_method: "biometric_or_pin",
    new_pin: "4321",
  });
  const k3Get = await apiReq(owner2.cookieHeader, "GET", `/api/auth/app-lock?user_id=${shop1.users.owner1.userId}`);
  const k3Patch = await apiReq(owner2.cookieHeader, "PATCH", "/api/auth/app-lock", {
    user_id: shop1.users.owner1.userId,
    lock_enabled: false,
  });
  const k3Verify = await apiReq(owner2.cookieHeader, "POST", "/api/auth/app-lock/verify-pin", {
    user_id: shop1.users.owner1.userId,
    pin: "4321",
  });
  const k3GetJson = k3Get.json as { lock_enabled?: boolean; has_pin?: boolean } | null;
  let owner1StillLocked = false;
  if (serviceClient) {
    const { data: o1Lock } = await serviceClient
      .from("user_app_locks")
      .select("lock_enabled")
      .eq("user_id", shop1.users.owner1.userId)
      .maybeSingle();
    owner1StillLocked = Boolean(o1Lock?.lock_enabled === true);
    await serviceClient.from("user_app_locks").delete().in("user_id", [shop1.users.owner1.userId, shop2.users.owner1.userId]);
  }
  record(
    "K",
    "K3: owner2 spoofing user_id=owner1 on /api/auth/app-lock never reads/alters owner1",
    k3Get.status === 200 &&
      k3GetJson?.lock_enabled === false &&
      k3GetJson?.has_pin === false &&
      k3Patch.status === 200 &&
      k3Verify.status !== 200 &&
      owner1StillLocked,
    `get=(${k3Get.status},en=${k3GetJson?.lock_enabled},pin=${k3GetJson?.has_pin}) patch=${k3Patch.status} verify=${k3Verify.status} owner1StillLocked=${owner1StillLocked}`
  );

  // K4: Cross-tenant staff takeover prevention (owner1 modifying QA02 staff)
  const k4Patch = await apiReq(owner1.cookieHeader, "PATCH", "/api/admin/members", {
    member_id: shop2.users.sales1.memberId,
    role: "admin",
    is_active: false,
  });
  const k4Delete = await apiReq(owner1.cookieHeader, "DELETE", "/api/admin/members", {
    member_id: shop2.users.sales1.memberId,
  });
  const k4Reset = await apiReq(owner1.cookieHeader, "POST", `/api/admin/staff/${shop2.users.sales1.memberId}/reset-password`, {
    temp_password: "TempPassword123!",
  });
  let qa02MemberUnchanged = true;
  if (serviceClient) {
    const { data: m2 } = await serviceClient
      .from("shop_members")
      .select("role, is_active")
      .eq("id", shop2.users.sales1.memberId)
      .single();
    qa02MemberUnchanged = Boolean(m2 && m2.role === "salesperson" && m2.is_active === true);
  }
  record(
    "K",
    "K4: owner1 cannot promote/deactivate/delete/reset QA02 staff (403/404, DB unchanged)",
    [k4Patch.status, k4Delete.status, k4Reset.status].every((st) => st === 403 || st === 404) && qa02MemberUnchanged,
    `patch=${k4Patch.status} del=${k4Delete.status} reset=${k4Reset.status} unchanged=${qa02MemberUnchanged}`
  );

  // K5: Vertical escalation — salesperson -> billing/finance/settings/staff/vault
  const k5Checkout = await apiReq(sales1K.cookieHeader, "POST", "/api/billing/checkout", { items: [] });
  const k5Dues = await apiReq(sales1K.cookieHeader, "GET", "/api/billing/dues");
  const k5Gstr = await apiReq(sales1K.cookieHeader, "GET", "/api/admin/finance/gstr1-export?type=hsn");
  const k5Settings = await apiReq(sales1K.cookieHeader, "PATCH", "/api/admin/settings", { shop_name: "Hacked" });
  const k5Members = await apiReq(sales1K.cookieHeader, "POST", "/api/admin/members", { email: "x@y.com" });
  const k5Vault = await apiReq(sales1K.cookieHeader, "GET", "/api/admin/vault");
  record(
    "K",
    "K5: sales1 blocked (403) on checkout, dues, GSTR-1 export, settings, members & vault",
    [k5Checkout.status, k5Dues.status, k5Gstr.status, k5Settings.status, k5Members.status, k5Vault.status].every((st) => st === 403),
    `checkout=${k5Checkout.status} dues=${k5Dues.status} gstr=${k5Gstr.status} settings=${k5Settings.status} members=${k5Members.status} vault=${k5Vault.status}`
  );

  // K6: Vertical escalation — cash1 & adminFull1 -> owner
  const k6CashSet = await apiReq(cash1.cookieHeader, "PATCH", "/api/admin/settings", { upi_id: "cash@upi" });
  const k6CashMem = await apiReq(cash1.cookieHeader, "PATCH", "/api/admin/members", { member_id: shop1.users.owner1.memberId, is_active: false });
  const k6AdmSelf = await apiReq(adminFull1.cookieHeader, "PATCH", "/api/admin/members", { member_id: shop1.users.adminFull.memberId, role: "owner" });
  const k6AdmOwner = await apiReq(adminFull1.cookieHeader, "PATCH", "/api/admin/members", { member_id: shop1.users.owner1.memberId, is_active: false });
  const k6AdmUpi = await apiReq(adminFull1.cookieHeader, "PATCH", "/api/admin/settings", { upi_id: "evil@upi" });
  const k6AdmGst = await apiReq(adminFull1.cookieHeader, "PATCH", "/api/admin/settings", { gstin: "37AAAAA0000A1Z5" });
  const k6AdmMode = await apiReq(adminFull1.cookieHeader, "PATCH", "/api/admin/settings", { billing_mode: "tax_invoice" });
  const k6AdmPart = await apiReq(adminFull1.cookieHeader, "PATCH", "/api/admin/settings", { allow_partial_payments: true });
  let rolesUnchanged = true;
  if (serviceClient) {
    const { data: o1 } = await serviceClient.from("shop_members").select("role, is_active").eq("id", shop1.users.owner1.memberId).single();
    const { data: a1 } = await serviceClient.from("shop_members").select("role, is_active").eq("id", shop1.users.adminFull.memberId).single();
    rolesUnchanged = Boolean(o1?.role === "owner" && o1?.is_active === true && a1?.role === "admin" && a1?.is_active === true);
  }
  record(
    "K",
    "K6: cash1 & adminFull1 blocked (403) escalating to owner or mutating owner-only settings",
    [k6CashSet.status, k6CashMem.status, k6AdmSelf.status, k6AdmOwner.status, k6AdmUpi.status, k6AdmGst.status, k6AdmMode.status, k6AdmPart.status].every((st) => st === 403) &&
      rolesUnchanged,
    `cash=${k6CashSet.status}/${k6CashMem.status} admRole=${k6AdmSelf.status}/${k6AdmOwner.status} admSet=${k6AdmUpi.status}/${k6AdmGst.status}/${k6AdmMode.status}/${k6AdmPart.status} dbOk=${rolesUnchanged}`
  );

  // K7: Deactivated staff session immediately revoked (via real API which evicts Redis RBAC cache)
  const k7MeBefore = await apiReq(sales1K.cookieHeader, "GET", "/api/auth/me");
  const k7Deact = await apiReq(owner1.cookieHeader, "PATCH", "/api/admin/members", {
    member_id: shop1.users.sales1.memberId,
    is_active: false,
  });
  const k7MeAfter = await apiReq(sales1K.cookieHeader, "GET", "/api/auth/me");
  const k7ItemsAfter = await apiReq(sales1K.cookieHeader, "GET", "/api/intake/items?filter=all");
  // Restore sales1 cleanly
  await apiReq(owner1.cookieHeader, "PATCH", "/api/admin/members", {
    member_id: shop1.users.sales1.memberId,
    is_active: true,
  });
  record(
    "K",
    "K7: Deactivating sales1 immediately revokes pre-existing session on /api/auth/me & /api/intake/items",
    k7MeBefore.status === 200 &&
      k7Deact.status === 200 &&
      (k7MeAfter.status === 401 || k7MeAfter.status === 403) &&
      (k7ItemsAfter.status === 401 || k7ItemsAfter.status === 403),
    `before=${k7MeBefore.status} deact=${k7Deact.status} meAfter=${k7MeAfter.status} itemsAfter=${k7ItemsAfter.status}`
  );

  // K8: Direct Supabase PostgREST bypass check with real sales1 & owner1 JWTs
  const k8Tables = ["shops", "invoices", "dress_items", "design_variants", "shop_members"];
  let k8AllReadsSafe = true;
  const k8ReadNotes: string[] = [];
  for (const tbl of k8Tables) {
    const col = tbl === "shops" ? "id" : "shop_id";
    const r = await fetch(`${SUPABASE_URL}/rest/v1/${tbl}?select=id&${col}=eq.${shop2.shopId}`, {
      headers: { apikey: ANON_KEY, Authorization: `Bearer ${sales1K.token}` },
    });
    const txt = await r.text();
    const ok = r.status === 401 || r.status === 403 || txt.trim() === "[]";
    if (!ok) k8AllReadsSafe = false;
    k8ReadNotes.push(`${tbl}:${r.status}:${txt.trim() === "[]" ? 0 : "ROWS"}`);
  }
  const k8Locks = await fetch(`${SUPABASE_URL}/rest/v1/user_app_locks?select=user_id`, {
    headers: { apikey: ANON_KEY, Authorization: `Bearer ${owner1.token}` },
  });
  const k8Cost = await fetch(`${SUPABASE_URL}/rest/v1/design_variants?select=cost_price&limit=1`, {
    headers: { apikey: ANON_KEY, Authorization: `Bearer ${sales1K.token}` },
  });
  const k8Pin = await fetch(`${SUPABASE_URL}/rest/v1/shops?select=staff_pin_hash&limit=1`, {
    headers: { apikey: ANON_KEY, Authorization: `Bearer ${sales1K.token}` },
  });
  const k8Comp = await fetch(`${SUPABASE_URL}/rest/v1/department_staff?select=compensation_note&limit=1`, {
    headers: { apikey: ANON_KEY, Authorization: `Bearer ${owner1.token}` },
  });
  const k8SelfPromote = await fetch(`${SUPABASE_URL}/rest/v1/shop_members?id=eq.${shop1.users.sales1.memberId}`, {
    method: "PATCH",
    headers: {
      apikey: ANON_KEY,
      Authorization: `Bearer ${sales1K.token}`,
      "Content-Type": "application/json",
      Prefer: "return=representation",
    },
    body: JSON.stringify({ role: "owner" }),
  });
  const k8SelfTxt = await k8SelfPromote.text();
  const k8SelfBlocked =
    k8SelfPromote.status === 401 ||
    k8SelfPromote.status === 403 ||
    k8SelfTxt.trim() === "[]";
  const k8ShopUpi = await fetch(`${SUPABASE_URL}/rest/v1/shops?id=eq.${shop1.shopId}`, {
    method: "PATCH",
    headers: { apikey: ANON_KEY, Authorization: `Bearer ${owner1.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ upi_id: "bypass@upi" }),
  });
  record(
    "K",
    "K8: Direct PostgREST cross-tenant reads, restricted cols & role/UPI writes all blocked",
    k8AllReadsSafe &&
      k8SelfBlocked &&
      [k8Locks.status, k8Cost.status, k8Pin.status, k8Comp.status, k8ShopUpi.status].every((st) => st === 401 || st === 403),
    `reads=[${k8ReadNotes.join(",")}] locks=${k8Locks.status} cols=${k8Cost.status}/${k8Pin.status}/${k8Comp.status} selfPromote=${k8SelfPromote.status}(${k8SelfTxt.trim() === "[]" ? "0rows" : "blocked"}) shopUpi=${k8ShopUpi.status}`
  );

  const passed = results.filter((r) => r.passed).length;
  const failed = results.filter((r) => !r.passed).length;
  console.log(`\n=== SUMMARY: ${passed} PASS / ${failed} FAIL (${results.length} total) ===`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error("Isolation suite crashed:", err);
  process.exit(1);
});
