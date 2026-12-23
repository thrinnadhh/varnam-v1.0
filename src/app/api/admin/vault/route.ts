import { NextResponse } from "next/server";
import { requireVaultAccess, checkFolderAccess } from "@/lib/vault/guard";
import { createAdminSupabaseClient, resolveAdminUsersByIds } from "@/lib/supabase/admin";

export async function GET(req: Request) {
  const guard = await requireVaultAccess(req);
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const url = new URL(req.url);
  const folderId = url.searchParams.get("folderId")?.trim() || null;
  const q = url.searchParams.get("q")?.trim().toLowerCase() || "";

  const admin = createAdminSupabaseClient();

  if (folderId) {
    const chk = await checkFolderAccess(admin, access.shopId, folderId, access.role);
    if (!chk.ok) {
      return NextResponse.json(
        { error: { code: chk.status === 403 ? "OWNER_ONLY_FOLDER" : "FOLDER_ERROR", message: chk.message } },
        { status: chk.status }
      );
    }
  }

  // Load all shop folders to build breadcrumbs and exclude nested descendants of owner_only folders
  const { data: allFolders, error: fErr } = await admin
    .from("vault_folders")
    .select("id, parent_id, name, owner_only, created_by, created_at, updated_at")
    .eq("shop_id", access.shopId)
    .order("name", { ascending: true });

  if (fErr) return NextResponse.json({ error: fErr.message }, { status: 500 });

  const folderById = new Map((allFolders ?? []).map((f) => [f.id as string, f]));
  const hiddenIds = new Set<string>();
  if (access.role !== "owner") {
    const isHidden = (id: string, seen = new Set<string>()): boolean => {
      if (seen.has(id)) return false;
      seen.add(id);
      const row = folderById.get(id);
      if (!row) return false;
      if (row.owner_only) return true;
      if (row.parent_id) return isHidden(row.parent_id as string, seen);
      return false;
    };
    for (const f of allFolders ?? []) {
      if (isHidden(f.id as string)) hiddenIds.add(f.id as string);
    }
  }

  const visibleFolders = (allFolders ?? []).filter((f) => !hiddenIds.has(f.id as string));

  // Build breadcrumbs
  const breadcrumbs: Array<{ id: string; name: string }> = [];
  let cur = folderId;
  const seenCrumb = new Set<string>();
  while (cur && !seenCrumb.has(cur)) {
    seenCrumb.add(cur);
    const f = folderById.get(cur);
    if (!f) break;
    breadcrumbs.unshift({ id: f.id as string, name: f.name as string });
    cur = (f.parent_id as string | null) ?? null;
  }

  const filteredFolders = visibleFolders.filter((f) => {
    if (q) return String(f.name).toLowerCase().includes(q);
    return (f.parent_id ?? null) === folderId;
  });

  let filesQuery = admin
    .from("vault_files")
    .select("id, folder_id, original_name, mime_type, size_bytes, notes, uploaded_by, created_at")
    .eq("shop_id", access.shopId)
    .order("created_at", { ascending: false })
    .limit(200);

  if (!q) {
    if (folderId) filesQuery = filesQuery.eq("folder_id", folderId);
    else filesQuery = filesQuery.is("folder_id", null);
  }

  const { data: rawFiles, error: fileErr } = await filesQuery;
  if (fileErr) return NextResponse.json({ error: fileErr.message }, { status: 500 });

  const filteredFiles = (rawFiles ?? []).filter((file) => {
    if (file.folder_id && hiddenIds.has(file.folder_id as string)) return false;
    if (q) return String(file.original_name).toLowerCase().includes(q);
    return true;
  });

  const userMap = await resolveAdminUsersByIds(admin, [
    ...filteredFolders.map((f) => f.created_by as string),
    ...filteredFiles.map((f) => f.uploaded_by as string),
  ]);

  return NextResponse.json({
    role: access.role,
    breadcrumbs,
    folders: filteredFolders.map((f) => ({
      ...f,
      created_by_name: userMap.get(f.created_by as string)?.name ?? "Staff",
    })),
    files: filteredFiles.map((f) => ({
      ...f,
      size_bytes: Number(f.size_bytes ?? 0),
      uploaded_by_name: userMap.get(f.uploaded_by as string)?.name ?? "Staff",
      ...(access.role === "owner"
        ? { uploaded_by_email: userMap.get(f.uploaded_by as string)?.email ?? null }
        : {}),
    })),
  });
}
