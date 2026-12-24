"use client";

import { ScreenLockSettingsCard } from "@/components/auth/ScreenLockSettingsCard";

export default function SecuritySettingsPage() {
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div>
        <h1 className="font-serif text-2xl font-bold text-[#1C1917]">
          Account Security &amp; Screen Lock
        </h1>
        <p className="mt-1 text-xs text-[#78716C]">
          Manage your personal Fingerprint / Face ID passkeys and automatic App Lock settings.
        </p>
      </div>
      <ScreenLockSettingsCard />
    </div>
  );
}
