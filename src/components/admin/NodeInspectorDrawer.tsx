"use client";

import { useEffect, useState } from "react";
import { X, ArrowRightLeft, RefreshCw, Unlink, CheckCircle2 } from "lucide-react";
import { apiFetch, ApiError } from "@/lib/api/client";
import { formatInr } from "@/lib/billing-math";
import { useToast } from "@/components/layout/ToastProvider";

export interface InspectedNodeData {
  kind: "item";
  itemId: string;
  variantId: string;
  colorLabel: string;
  sizeCode: string;
  shelfNote: string | null;
  retailPrice: number;
  costPrice: number | null;
  status: string;
  tagId: string | null;
  tagCode: string | null;
  shortToken: string | null;
  originGroupCode: string | null;
  events: Array<{
    id: string;
    event_type: string;
    note: string | null;
    created_at: string;
  }>;
}

export function NodeInspectorDrawer({
  node,
  otherGroups,
  onClose,
  onChanged,
}: {
  node: InspectedNodeData | null;
  otherGroups: Array<{ id: string; group_code: string; title: string }>;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { pushToast } = useToast();
  const [shelfNote, setShelfNote] = useState(node?.shelfNote ?? "");
  const [targetGroupId, setTargetGroupId] = useState(otherGroups[0]?.id ?? "");
  const [replaceQuery, setReplaceQuery] = useState("");
  const [busy, setBusy] = useState(false);

  const nodeId = node?.itemId ?? null;
  const nodeShelfNote = node?.shelfNote ?? "";
  const defaultGroupId = otherGroups[0]?.id ?? "";

  useEffect(() => {
    setShelfNote(nodeShelfNote);
    setTargetGroupId(defaultGroupId);
    setReplaceQuery("");
  }, [nodeId, nodeShelfNote, defaultGroupId]);

  if (!node) return null;

  async function saveShelf() {
    if (!node) return;
    setBusy(true);
    try {
      await apiFetch(`/api/inventory/items/${node.itemId}`, {
        method: "PATCH",
        body: JSON.stringify({ shelf_note: shelfNote }),
      });
      pushToast("Shelf note updated");
      onChanged();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : "Update failed", "err");
    } finally {
      setBusy(false);
    }
  }

  async function moveGroup() {
    if (!node || !targetGroupId) return;
    setBusy(true);
    try {
      await apiFetch("/api/inventory/items/move", {
        method: "POST",
        body: JSON.stringify({
          target_group_id: targetGroupId,
          variant_id: node.variantId,
          dress_item_id: node.itemId,
        }),
      });
      pushToast("Moved piece to target group");
      onChanged();
      onClose();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : "Move failed", "err");
    } finally {
      setBusy(false);
    }
  }

  async function replaceTag() {
    if (!node || !replaceQuery.trim()) return;
    setBusy(true);
    try {
      const lookup = await apiFetch<{ tag: { id: string; tag_code: string } }>(
        `/api/qr/lookup?q=${encodeURIComponent(replaceQuery.trim())}`
      );
      await apiFetch("/api/qr/replace", {
        method: "POST",
        body: JSON.stringify({
          dress_item_id: node.itemId,
          new_qr_tag_id: lookup.tag.id,
          old_reason: "damaged",
        }),
      });
      pushToast(`Replaced tag with ${lookup.tag.tag_code}`);
      setReplaceQuery("");
      onChanged();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : "Replace failed", "err");
    } finally {
      setBusy(false);
    }
  }

  async function unclip() {
    if (!node || !node.tagId) return;
    setBusy(true);
    try {
      await apiFetch("/api/qr/unclip", {
        method: "POST",
        body: JSON.stringify({ qr_tag_ids: [node.tagId] }),
      });
      pushToast(`Freed tag ${node.tagCode}`);
      onChanged();
      onClose();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : "Unclip failed", "err");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-y-0 right-0 z-50 flex w-full max-w-sm flex-col border-l border-[var(--line)] bg-white p-5 shadow-2xl overflow-y-auto space-y-4">
      <div className="flex items-start justify-between">
        <div>
          <p className="font-mono text-xs font-bold text-[#B45309]">{node.tagCode || "Untagged"}</p>
          <h2 className="text-base font-bold">{node.colorLabel} ({node.sizeCode})</h2>
          <p className="text-xs text-[var(--muted)]">{formatInr(node.retailPrice)}</p>
        </div>
        <button type="button" onClick={onClose} className="rounded-full p-1.5 hover:bg-neutral-100">
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="space-y-2 rounded-2xl bg-[var(--bg)] p-3 text-xs">
        <label className="font-semibold">Shelf Note</label>
        <div className="flex gap-2">
          <input value={shelfNote} onChange={(e) => setShelfNote(e.target.value)} className="flex-1 rounded-lg border border-[var(--line)] bg-white px-2.5 py-1.5" />
          <button type="button" disabled={busy} onClick={() => void saveShelf()} className="rounded-lg bg-[var(--ink)] px-3 py-1.5 font-semibold text-white">
            Save
          </button>
        </div>
      </div>

      {otherGroups.length > 0 && (
        <div className="space-y-2 rounded-2xl bg-[var(--bg)] p-3 text-xs">
          <label className="inline-flex items-center gap-1 font-semibold">
            <ArrowRightLeft className="h-3.5 w-3.5" /> Move to Group
          </label>
          <div className="flex gap-2">
            <select value={targetGroupId} onChange={(e) => setTargetGroupId(e.target.value)} className="flex-1 rounded-lg border border-[var(--line)] bg-white px-2 py-1.5">
              {otherGroups.map((g) => (
                <option key={g.id} value={g.id}>{g.group_code} — {g.title}</option>
              ))}
            </select>
            <button type="button" disabled={busy} onClick={() => void moveGroup()} className="rounded-lg bg-sky-600 px-3 py-1.5 font-semibold text-white">
              Move
            </button>
          </div>
        </div>
      )}

      <div className="space-y-2 rounded-2xl bg-[var(--bg)] p-3 text-xs">
        <label className="inline-flex items-center gap-1 font-semibold">
          <RefreshCw className="h-3.5 w-3.5" /> Replace QR Tag
        </label>
        <div className="flex gap-2">
          <input value={replaceQuery} onChange={(e) => setReplaceQuery(e.target.value)} placeholder="New tag code / suffix" className="flex-1 rounded-lg border border-[var(--line)] bg-white px-2.5 py-1.5 font-mono" />
          <button type="button" disabled={busy} onClick={() => void replaceTag()} className="rounded-lg bg-[var(--ink)] px-3 py-1.5 font-semibold text-white">
            Swap
          </button>
        </div>
      </div>

      {node.status === "sold" && node.tagId && (
        <button type="button" disabled={busy} onClick={() => void unclip()} className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-amber-600 text-xs font-bold text-white">
          <Unlink className="h-4 w-4" /> Unclip &amp; Free Tag
        </button>
      )}

      <div className="pt-2">
        <p className="mb-2 text-[10px] font-bold uppercase text-[var(--muted)]">Audit Timeline</p>
        <div className="space-y-1.5">
          {node.events.map((ev) => (
            <div key={ev.id} className="flex items-start gap-2 text-[11px]">
              <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0 text-emerald-600" />
              <div>
                <span className="font-mono font-semibold">{ev.event_type}</span>
                {ev.note && <span className="ml-1 text-[var(--muted)]">— {ev.note}</span>}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
