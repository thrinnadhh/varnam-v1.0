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

  const passed = results.filter((r) => r.passed).length;
  const failed = results.filter((r) => !r.passed).length;
  console.log(`\n=== SUMMARY: ${passed} PASS / ${failed} FAIL (${results.length} total) ===`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error("Isolation suite crashed:", err);
  process.exit(1);
});
