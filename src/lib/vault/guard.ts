import { NextResponse } from "next/server";
import { requireStaffAccess, type StaffAccessContext } from "@/lib/auth-guard";
import { requireActiveSubscription } from "@/lib/subscription-guard";
import type { createAdminSupabaseClient } from "@/lib/supabase/admin";

export async function requireVaultAccess(
  req: Request,
  options?: { requireWrite?: boolean }
): Promise<{ ok: true; access: StaffAccessContext } | { ok: false; response: NextResponse }> {
  const guard = await requireStaffAccess(req, ["staff:manage_branch", "staff:manage_admins"]);
  if (!guard.ok) return guard;

  if (guard.access.role !== "owner" && guard.access.role !== "admin") {
    return {
      ok: false,
      response: NextResponse.json(
        { error: { code: "VAULT_FORBIDDEN", message: "Vault is restricted to Owners and Admins." } },
        { status: 403 }
      ),
    };
  }

  if (options?.requireWrite) {
    const subCheck = await requireActiveSubscription(guard.access.shopId);
    if (!subCheck.ok) return subCheck;
  }

  return guard;
}

/**
 * Checks whether a folder belongs to `shopId` and whether ANY ancestor up to root is `owner_only`.
 */
export async function checkFolderAccess(
  admin: ReturnType<typeof createAdminSupabaseClient>,
  shopId: string,
  folderId: string | null,
  role: string
): Promise<{ ok: true; folder: { id: string; parent_id: string | null; owner_only: boolean; name: string } | null } | { ok: false; status: number; message: string }> {
  if (!folderId) return { ok: true, folder: null };

  const visited = new Set<string>();
  let curId: string | null = folderId;
  let targetFolder: { id: string; parent_id: string | null; owner_only: boolean; name: string } | null = null;

  while (curId) {
    if (visited.has(curId)) {
      return { ok: false, status: 400, message: "Circular folder hierarchy detected." };
    }
    visited.add(curId);

    const { data, error } = await admin
      .from("vault_folders")
      .select("id, parent_id, owner_only, name")
      .eq("id", curId)
      .eq("shop_id", shopId)
      .maybeSingle();

    if (error) return { ok: false, status: 500, message: error.message };
    if (!data) return { ok: false, status: 404, message: "Folder not found." };

    const row = data as { id: string; parent_id: string | null; owner_only: boolean; name: string };
    if (!targetFolder) targetFolder = row;

    if (row.owner_only && role !== "owner") {
      return {
        ok: false,
        status: 403,
        message: "This folder is marked Owner Only.",
      };
    }

    curId = row.parent_id;
  }

  return { ok: true, folder: targetFolder };
}
