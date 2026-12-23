import type { ReactNode } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ShieldAlert } from "lucide-react";
import { SuperAdminShell } from "@/components/super-admin/SuperAdminShell";
import { requirePlatformSuperAdmin } from "@/lib/super-admin-guard";

export default async function SuperAdminLayout({ children }: { children: ReactNode }) {
  const guard = await requirePlatformSuperAdmin();
  if (!guard.ok) {
    if (guard.response.status === 401) {
      redirect("/login?next=%2Fsuper-admin");
    }
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FAF8F5] p-6 text-[#0B1B3D]">
        <div className="max-w-sm rounded-3xl border border-rose-200 bg-white p-7 text-center shadow-sm">
          <ShieldAlert className="mx-auto h-10 w-10 text-rose-600" />
          <h1 className="mt-3 text-lg font-bold">Super Admin Access Required</h1>
          <p className="mt-1 text-xs text-[#78716C]">
            This control plane is restricted to authorized platform administrators.
          </p>
          <Link
            href="/"
            className="mt-5 inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[#0B1B3D] px-5 text-xs font-semibold text-white"
          >
            Return Home
          </Link>
        </div>
      </div>
    );
  }
  return <SuperAdminShell>{children}</SuperAdminShell>;
}
