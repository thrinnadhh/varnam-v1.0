"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Folder,
  FolderPlus,
  FileText,
  FileSpreadsheet,
  Image as ImageIcon,
  Lock,
  Upload,
  Search,
  Download,
  Trash2,
  Pencil,
  Loader2,
  ChevronRight,
  AlertCircle,
  X,
} from "lucide-react";
import { RouteGuard } from "@/components/rbac/RouteGuard";
import { extractApiError } from "@/lib/api/client";

interface VaultFolder {
  id: string;
  parent_id: string | null;
  name: string;
  owner_only: boolean;
  created_by_name?: string;
  created_at: string;
}

interface VaultFile {
  id: string;
  folder_id: string | null;
  original_name: string;
  mime_type: string;
  size_bytes: number;
  notes: string | null;
  uploaded_by_name?: string;
  created_at: string;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function fileIcon(mime: string) {
  if (mime.startsWith("image/")) return <ImageIcon className="h-5 w-5 text-[#1F6E58]" />;
  if (mime.includes("csv") || mime.includes("sheet") || mime.includes("excel")) {
    return <FileSpreadsheet className="h-5 w-5 text-[#C8922A]" />;
  }
  return <FileText className="h-5 w-5 text-[#1B2A4A]" />;
}

function VaultInner() {
  const [role, setRole] = useState<"owner" | "admin">("admin");
  const [folderId, setFolderId] = useState<string | null>(null);
  const [breadcrumbs, setBreadcrumbs] = useState<Array<{ id: string; name: string }>>([]);
  const [folders, setFolders] = useState<VaultFolder[]>([]);
  const [files, setFiles] = useState<VaultFile[]>([]);
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  // New folder modal
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [newFolderOwnerOnly, setNewFolderOwnerOnly] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const sp = new URLSearchParams();
      if (folderId) sp.set("folderId", folderId);
      if (q.trim()) sp.set("q", q.trim());
      const res = await fetch(`/api/admin/vault?${sp.toString()}`, { cache: "no-store" });
      const json = (await res.json().catch(() => null)) as {
        role?: string;
        breadcrumbs?: Array<{ id: string; name: string }>;
        folders?: VaultFolder[];
        files?: VaultFile[];
        error?: unknown;
      } | null;
      if (!res.ok) {
        setError(extractApiError(json, "Failed to load Vault").message);
        return;
      }
      setRole(json?.role === "owner" ? "owner" : "admin");
      setBreadcrumbs(json?.breadcrumbs ?? []);
      setFolders(json?.folders ?? []);
      setFiles(json?.files ?? []);
    } catch {
      setError("Network error while loading Vault.");
    } finally {
      setLoading(false);
    }
  }, [folderId, q]);

  useEffect(() => {
    void load();
  }, [load]);

  async function createFolder(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMsg(null);
    try {
      const res = await fetch("/api/admin/vault/folders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newFolderName.trim(),
          parentId: folderId,
          ownerOnly: role === "owner" ? newFolderOwnerOnly : false,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(extractApiError(json, "Failed to create folder").message);
        return;
      }
      setNewFolderOpen(false);
      setNewFolderName("");
      setNewFolderOwnerOnly(false);
      setMsg("Folder created.");
      await load();
    } catch {
      setError("Network error while creating folder.");
    }
  }

  async function renameFolder(folder: VaultFolder) {
    const next = prompt(`Rename folder "${folder.name}":`, folder.name)?.trim();
    if (!next || next === folder.name) return;
    setError(null);
    try {
      const res = await fetch(`/api/admin/vault/folders/${folder.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: next }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(extractApiError(json, "Failed to rename folder").message);
        return;
      }
      await load();
    } catch {
      setError("Network error while renaming folder.");
    }
  }

  async function deleteFolder(folder: VaultFolder) {
    if (!confirm(`Delete folder "${folder.name}" and all files inside it?`)) return;
    setError(null);
    try {
      const res = await fetch(`/api/admin/vault/folders/${folder.id}`, { method: "DELETE" });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(extractApiError(json, "Failed to delete folder").message);
        return;
      }
      setMsg("Folder deleted.");
      await load();
    } catch {
      setError("Network error while deleting folder.");
    }
  }

  async function uploadFile(file: File) {
    if (file.size > 10 * 1024 * 1024) {
      setError("File exceeds 10 MB limit.");
      return;
    }
    setUploading(true);
    setError(null);
    setMsg(null);
    try {
      const mimeType = file.type || "application/octet-stream";
      const presignRes = await fetch("/api/admin/vault/files/presign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          filename: file.name,
          mimeType,
          sizeBytes: file.size,
          folderId,
        }),
      });
      const presignJson = (await presignRes.json().catch(() => null)) as {
        uploadUrl?: string;
        storageKey?: string;
        error?: unknown;
      } | null;
      if (!presignRes.ok || !presignJson?.uploadUrl || !presignJson?.storageKey) {
        setError(extractApiError(presignJson, "Could not start upload").message);
        return;
      }

      const putRes = await fetch(presignJson.uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": mimeType },
        body: file,
      });
      if (!putRes.ok) {
        setError("Private storage upload failed. Please try again.");
        return;
      }

      const saveRes = await fetch("/api/admin/vault/files", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          storageKey: presignJson.storageKey,
          originalName: file.name,
          mimeType,
          sizeBytes: file.size,
          folderId,
        }),
      });
      const saveJson = await saveRes.json().catch(() => null);
      if (!saveRes.ok) {
        setError(extractApiError(saveJson, "Failed to save file metadata").message);
        return;
      }
      setMsg(`Uploaded "${file.name}" securely.`);
      await load();
    } catch {
      setError("Network error during upload.");
    } finally {
      setUploading(false);
    }
  }

  async function downloadFile(file: VaultFile, inline = false) {
    setError(null);
    try {
      const res = await fetch(
        `/api/admin/vault/files/${file.id}/download${inline ? "?inline=1" : ""}`,
        { cache: "no-store" }
      );
      const json = (await res.json().catch(() => null)) as {
        downloadUrl?: string;
        error?: unknown;
      } | null;
      if (!res.ok || !json?.downloadUrl) {
        setError(extractApiError(json, "Could not generate download link").message);
        return;
      }
      window.open(json.downloadUrl, "_blank", "noopener,noreferrer");
    } catch {
      setError("Network error while downloading file.");
    }
  }

  async function deleteFile(file: VaultFile) {
    if (!confirm(`Delete "${file.original_name}" permanently from Vault?`)) return;
    setError(null);
    try {
      const res = await fetch(`/api/admin/vault/files/${file.id}`, { method: "DELETE" });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(extractApiError(json, "Failed to delete file").message);
        return;
      }
      setMsg(`Deleted "${file.original_name}".`);
      await load();
    } catch {
      setError("Network error while deleting file.");
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-serif text-2xl font-semibold text-[#1B2A4A] flex items-center gap-2">
            <Lock className="h-5 w-5 text-[#C8922A]" />
            Document Vault
          </h1>
          <p className="text-xs text-[#5C554E]">
            Private boutique storage for GST certificates, vendor invoices, lease agreements &amp; CSVs.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setNewFolderOpen(true)}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#E4D7C5] bg-white px-3.5 text-xs font-semibold text-[#1B2A4A] hover:bg-[#F3ECE1]"
          >
            <FolderPlus className="h-4 w-4 text-[#C8922A]" />
            New Folder
          </button>
          <label className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-xl bg-[#1B2A4A] px-4 text-xs font-semibold text-[#FAF6F0] hover:bg-[#111B31]">
            {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
            Upload File
            <input
              type="file"
              className="hidden"
              accept=".pdf,.jpg,.jpeg,.png,.webp,.csv,.xlsx,.docx,.txt"
              disabled={uploading}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void uploadFile(f);
                e.target.value = "";
              }}
            />
          </label>
        </div>
      </div>

      {/* Breadcrumbs + Search */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E4D7C5] bg-white px-4 py-2.5">
        <nav className="flex flex-wrap items-center gap-1 text-xs font-semibold" aria-label="Vault breadcrumbs">
          <button
            type="button"
            onClick={() => setFolderId(null)}
            className={`rounded px-1.5 py-0.5 hover:bg-[#F3ECE1] ${!folderId ? "text-[#1B2A4A]" : "text-[#5C554E]"}`}
          >
            Vault
          </button>
          {breadcrumbs.map((b) => (
            <span key={b.id} className="inline-flex items-center gap-1">
              <ChevronRight className="h-3.5 w-3.5 text-[#E4D7C5]" />
              <button
                type="button"
                onClick={() => setFolderId(b.id)}
                className="rounded px-1.5 py-0.5 text-[#1B2A4A] hover:bg-[#F3ECE1]"
              >
                {b.name}
              </button>
            </span>
          ))}
        </nav>

        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#5C554E]" />
          <input
            type="text"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search files & folders..."
            className="h-9 w-full rounded-lg border border-[#E4D7C5] bg-[#FAF6F0] pl-8 pr-3 text-xs focus:border-[#1B2A4A] focus:outline-none"
          />
        </div>
      </div>

      {error && (
        <div role="alert" className="flex items-center gap-2 rounded-xl border border-[#C84B31]/30 bg-[#FBEAE6] px-4 py-2.5 text-xs font-medium text-[#C84B31]">
          <AlertCircle className="h-4 w-4 shrink-0" /> {error}
        </div>
      )}
      {msg && (
        <div className="rounded-xl border border-[#1F6E58]/30 bg-[#E6F2EE] px-4 py-2.5 text-xs font-medium text-[#1F6E58]">
          {msg}
        </div>
      )}

      {/* Drag and drop zone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragActive(false);
          const f = e.dataTransfer.files?.[0];
          if (f) void uploadFile(f);
        }}
        className={`rounded-2xl border-2 border-dashed p-4 text-center text-xs transition ${
          dragActive
            ? "border-[#C8922A] bg-[#F6EAD2]/60 text-[#1B2A4A]"
            : "border-[#E4D7C5] bg-[#FAF6F0]/70 text-[#5C554E]"
        }`}
      >
        Drag &amp; drop a file here (PDF, JPEG, PNG, WebP, CSV, XLSX, DOCX, TXT · max 10 MB)
      </div>

      {loading ? (
        <div className="flex items-center justify-center gap-2 py-12 text-xs text-[#5C554E]">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading Vault...
        </div>
      ) : folders.length === 0 && files.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[#E4D7C5] bg-white p-12 text-center">
          <Folder className="mx-auto h-9 w-9 text-[#C8922A]/60" />
          <p className="mt-2 text-sm font-semibold text-[#1B2A4A]">
            No files in this folder yet
          </p>
          <p className="mt-1 text-xs text-[#5C554E]">
            Create a folder or upload important boutique documents securely.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {folders.length > 0 && (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {folders.map((f) => (
                <div
                  key={f.id}
                  className="flex items-center justify-between gap-2 rounded-2xl border border-[#E4D7C5] bg-white p-3.5 transition hover:border-[#C8922A]"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setQ("");
                      setFolderId(f.id);
                    }}
                    className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                  >
                    <Folder className="h-5 w-5 shrink-0 text-[#C8922A]" />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-[#1B2A4A]">{f.name}</p>
                      {f.owner_only && (
                        <span className="inline-flex items-center gap-1 rounded bg-[#F6EAD2] px-1.5 py-0.5 text-[10px] font-bold text-[#C8922A]">
                          <Lock className="h-2.5 w-2.5" /> Owner Only
                        </span>
                      )}
                    </div>
                  </button>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => void renameFolder(f)}
                      title="Rename folder"
                      className="rounded-lg p-1.5 text-[#5C554E] hover:bg-[#F3ECE1] hover:text-[#1B2A4A]"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void deleteFolder(f)}
                      title="Delete folder"
                      className="rounded-lg p-1.5 text-[#5C554E] hover:bg-[#FBEAE6] hover:text-[#C84B31]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {files.length > 0 && (
            <div className="overflow-x-auto rounded-2xl border border-[#E4D7C5] bg-white">
              <table className="w-full min-w-[600px] text-left text-xs">
                <thead className="border-b border-[#E4D7C5] bg-[#F3ECE1]/70 text-[11px] uppercase text-[#5C554E]">
                  <tr>
                    <th className="px-4 py-2.5">File Name</th>
                    <th className="px-4 py-2.5">Size</th>
                    <th className="px-4 py-2.5">Uploaded By</th>
                    <th className="px-4 py-2.5">Date</th>
                    <th className="px-4 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4D7C5]">
                  {files.map((file) => (
                    <tr key={file.id} className="hover:bg-[#FAF6F0]/60">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2.5">
                          {fileIcon(file.mime_type)}
                          <span className="font-semibold text-[#1B2A4A]">{file.original_name}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono tabular-nums text-[#5C554E]">
                        {formatBytes(file.size_bytes)}
                      </td>
                      <td className="px-4 py-3 text-[#5C554E]">{file.uploaded_by_name || "Staff"}</td>
                      <td className="px-4 py-3 font-mono tabular-nums text-[#5C554E]">
                        {new Date(file.created_at).toLocaleDateString("en-IN")}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void downloadFile(file, false)}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#E4D7C5] px-2.5 py-1.5 text-[11px] font-semibold text-[#1B2A4A] hover:bg-[#F3ECE1]"
                          >
                            <Download className="h-3.5 w-3.5" /> Download
                          </button>
                          <button
                            type="button"
                            onClick={() => void deleteFile(file)}
                            title="Delete file"
                            className="rounded-lg p-1.5 text-[#5C554E] hover:bg-[#FBEAE6] hover:text-[#C84B31]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {newFolderOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4">
          <form
            onSubmit={createFolder}
            className="w-full max-w-sm space-y-4 rounded-2xl border border-[#E4D7C5] bg-[#FAF6F0] p-6 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-serif text-lg font-semibold text-[#1B2A4A]">New Folder</h2>
              <button type="button" onClick={() => setNewFolderOpen(false)} className="text-[#5C554E]">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div>
              <label htmlFor="vaultFolderName" className="block text-xs font-semibold text-[#1B2A4A]">
                Folder Name
              </label>
              <input
                id="vaultFolderName"
                required
                maxLength={100}
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                placeholder="e.g. GST Certificates"
                className="mt-1.5 h-10 w-full rounded-lg border border-[#E4D7C5] bg-white px-3 text-sm focus:border-[#1B2A4A] focus:outline-none"
              />
            </div>
            {role === "owner" && (
              <label className="flex items-center gap-2 text-xs font-medium text-[#1B2A4A]">
                <input
                  type="checkbox"
                  checked={newFolderOwnerOnly}
                  onChange={(e) => setNewFolderOwnerOnly(e.target.checked)}
                  className="accent-[#1B2A4A]"
                />
                Owner Only (hide from Admins)
              </label>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setNewFolderOpen(false)}
                className="rounded-lg border border-[#E4D7C5] bg-white px-4 py-2 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[#1B2A4A] px-4 py-2 text-xs font-semibold text-[#FAF6F0]"
              >
                Create Folder
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

export default function AdminVaultPage() {
  return (
    <RouteGuard requiredPermission={["staff:manage_branch", "staff:manage_admins"]}>
      <VaultInner />
    </RouteGuard>
  );
}
