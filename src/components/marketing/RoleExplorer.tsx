"use client";

import { useState } from "react";
import { Check, Lock, Shield, Globe } from "lucide-react";
import { ROLES } from "@/lib/marketing/data";

export function RoleExplorer() {
  const [activeId, setActiveId] = useState(ROLES[0].id);
  const role = ROLES.find((r) => r.id === activeId) ?? ROLES[0];

  return (
    <div>
      <div
        role="tablist"
        aria-label="Varnam Roles"
        className="grid grid-cols-2 gap-2 rounded-xl border border-sand-border bg-sand-surface p-1.5 sm:grid-cols-4"
      >
        {ROLES.map((item) => {
          const active = item.id === activeId;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveId(item.id)}
              className={`rounded-lg px-3 py-2.5 text-sm font-semibold transition-all ${
                active
                  ? "bg-indigo text-warm-sand shadow-sm"
                  : "text-ink-muted hover:bg-warm-sand hover:text-indigo"
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      <div className="mt-5 rounded-2xl border border-sand-border bg-white p-6 shadow-sm sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-sand-border pb-4">
          <div>
            <span className="font-mono text-xs font-semibold text-saffron-gold">
              Workspace: {role.route}
            </span>
            <h3 className="font-display mt-1 text-2xl font-semibold text-indigo">
              {role.label}
            </h3>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-sand-surface px-3 py-1 text-xs font-semibold text-indigo">
            <Shield className="h-3.5 w-3.5 text-silk-emerald" />
            Role-Enforced on Server
          </span>
        </div>

        <p className="mt-4 max-w-2xl text-sm leading-relaxed text-ink-muted sm:text-base">
          {role.summary}
        </p>

        <ul className="mt-6 grid gap-3 sm:grid-cols-2">
          {role.capabilities.map((cap) => (
            <li
              key={cap}
              className="flex items-start gap-2.5 rounded-xl border border-sand-border/80 bg-warm-sand/60 p-3.5 text-sm text-ink"
            >
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-silk-emerald" />
              <span>{cap}</span>
            </li>
          ))}
        </ul>

        <div className="mt-6 flex items-start gap-2.5 rounded-xl border border-madder-coral/25 bg-coral-soft/70 px-4 py-3 text-xs font-medium text-ink sm:text-sm">
          <Lock className="mt-0.5 h-4 w-4 shrink-0 text-madder-coral" />
          <span>
            <strong className="text-madder-coral">Hard Guardrail:</strong>{" "}
            {role.guardrail}
          </span>
        </div>
      </div>

      {/* Multi-tenant architectural callout */}
      <div className="mt-5 flex flex-col items-start justify-between gap-4 rounded-2xl border border-indigo/15 bg-indigo-deep p-6 text-warm-sand sm:flex-row sm:items-center">
        <div className="flex items-start gap-3">
          <Globe className="mt-0.5 h-5 w-5 shrink-0 text-saffron-gold" />
          <div>
            <h4 className="font-display text-lg font-semibold">
              Dedicated Sub-Domain &amp; Multi-Tenant Readiness
            </h4>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-warm-sand/75 sm:text-sm">
              Every boutique gets strict Postgres Row-Level Security isolation,
              isolated R2 media storage, live health &amp; quota visibility, and
              clean <span className="font-mono text-saffron-gold">/q/[token]</span>{" "}
              customer lookbook cards that never leak internal cost prices.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
