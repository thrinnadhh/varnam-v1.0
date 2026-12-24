"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, Bell, Check } from "lucide-react";
import { extractApiError } from "@/lib/api/client";
import { useStaffSession } from "@/hooks/useStaffSession";

interface OwnerNotice {
  id: string;
  title: string;
  message: string;
  severity: "info" | "warning" | "urgent";
  is_dismissible: boolean;
  created_at: string;
}

const DISMISS_STORAGE_PREFIX = "varnam_notice_dismissed:";

function isDismissedInSession(noticeId: string): boolean {
  try {
    return typeof window !== "undefined" && window.sessionStorage.getItem(`${DISMISS_STORAGE_PREFIX}${noticeId}`) === "1";
  } catch {
    return false;
  }
}

function markDismissedInSession(noticeId: string): void {
  try {
    if (typeof window !== "undefined") {
      window.sessionStorage.setItem(`${DISMISS_STORAGE_PREFIX}${noticeId}`, "1");
    }
  } catch {
    // ignore storage errors (e.g. private browsing restrictions)
  }
}

export function OwnerNoticePopup({ enabled }: { enabled: boolean }) {
  const { role, loading: sessionLoading } = useStaffSession({ redirectOnUnauth: false });
  const [notices, setNotices] = useState<OwnerNotice[]>([]);
  const [acking, setAcking] = useState(false);
  const [ackError, setAckError] = useState<string | null>(null);

  const isOwner = role === "owner";

  useEffect(() => {
    if (!enabled || sessionLoading) return;
    fetch("/api/admin/notices", { cache: "no-store" })
      .then(async (r) => (r.ok ? ((await r.json()) as { notices?: OwnerNotice[] }) : null))
      .then((d) => {
        if (d?.notices) {
          setNotices(
            isOwner ? d.notices : d.notices.filter((n) => !isDismissedInSession(n.id))
          );
        }
      })
      .catch(() => {});
  }, [enabled, sessionLoading, isOwner]);

  if (!enabled || sessionLoading || notices.length === 0) return null;
  const active = notices[0];

  function dismissForNow() {
    markDismissedInSession(active.id);
    setAckError(null);
    setNotices((prev) => prev.filter((n) => n.id !== active.id));
  }

  async function acknowledge() {
    setAcking(true);
    setAckError(null);
    try {
      const res = await fetch(`/api/admin/notices/${active.id}/ack`, { method: "POST" });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        const { message } = extractApiError(
          body,
          res.status === 403
            ? "Only the Shop Owner can acknowledge this urgent notice."
            : "Failed to acknowledge notice. Please try again."
        );
        setAckError(message);
        return;
      }
      setNotices((prev) => prev.filter((n) => n.id !== active.id));
    } catch {
      setAckError("Network error while acknowledging notice.");
    } finally {
      setAcking(false);
    }
  }

  const urgent = active.severity === "urgent";
  return (
    <div className="no-print fixed inset-0 z-[90] flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
      <div className="w-full max-w-md rounded-3xl border border-[#E6DDD0] bg-white p-6 shadow-2xl space-y-4">
        <div className="flex items-start gap-3">
          <div className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${urgent ? "bg-rose-100 text-[#C2410C]" : "bg-[#FEF3C7] text-[#D97706]"}`}>
            {urgent ? <AlertTriangle className="h-5 w-5" /> : <Bell className="h-5 w-5" />}
          </div>
          <div>
            <p className="font-mono text-[10px] font-bold uppercase tracking-wider text-[#78716C]">
              Platform Notice
            </p>
            <h2 className="font-serif text-xl font-bold text-[#0B1B3D]">{active.title}</h2>
          </div>
        </div>
        <p className="text-xs leading-relaxed text-[#1C1917]">{active.message}</p>
        {!isOwner && (
          <div
            role="status"
            className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900"
          >
            Owner acknowledgment required. You can dismiss this notice for your current session and continue working.
          </div>
        )}
        {ackError && (
          <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
            {ackError}
          </p>
        )}
        <div className="flex justify-end gap-2">
          {isOwner ? (
            <button
              type="button"
              disabled={acking}
              onClick={() => void acknowledge()}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#0B1B3D] px-5 text-xs font-bold text-white hover:bg-[#1E293B] disabled:opacity-60"
            >
              <Check className="h-4 w-4" /> Acknowledge
            </button>
          ) : (
            <button
              type="button"
              onClick={dismissForNow}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#0B1B3D] px-5 text-xs font-bold text-white hover:bg-[#1E293B]"
            >
              Dismiss for Now
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
