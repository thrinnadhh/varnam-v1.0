"use client";

import Link from "next/link";
import { useState } from "react";
import { Menu, X, ArrowUpRight } from "lucide-react";
import { BrandLogo } from "@/components/marketing/BrandLogo";

const NAV_LINKS = [
  { href: "/#problems", label: "Problems" },
  { href: "/#roles", label: "Roles" },
  { href: "/#billing", label: "Billing" },
  { href: "/#owner-controls", label: "Owner Controls" },
  { href: "/pricing", label: "Pricing" },
];

export function Navbar() {
  const [open, setOpen] = useState(false);

  return (
    <header className="sticky top-0 z-40 border-b border-sand-border/80 bg-warm-sand/95 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
        <Link href="/" aria-label="Varnam Home" onClick={() => setOpen(false)}>
          <BrandLogo />
        </Link>

        <nav
          aria-label="Primary"
          className="hidden items-center gap-7 text-sm font-medium text-ink-muted md:flex"
        >
          {NAV_LINKS.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="transition-colors hover:text-indigo"
            >
              {item.label}
            </Link>
          ))}
        </nav>

        <div className="hidden items-center gap-3 md:flex">
          <a
            href="/login"
            className="inline-flex items-center gap-1 rounded-lg px-3 py-2 text-sm font-medium text-indigo transition-colors hover:bg-sand-surface"
          >
            Staff Login
            <ArrowUpRight className="h-3.5 w-3.5 opacity-70" />
          </a>
          <a
            href="/register"
            className="rounded-lg bg-indigo px-4 py-2 text-sm font-semibold text-warm-sand shadow-sm transition-colors hover:bg-indigo-deep"
          >
            Register Shop
          </a>
        </div>

        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-sand-border bg-warm-sand text-indigo md:hidden"
          aria-label={open ? "Close menu" : "Open menu"}
          aria-expanded={open}
        >
          {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </div>

      {open && (
        <div className="border-t border-sand-border bg-warm-sand px-4 pb-5 pt-3 md:hidden">
          <nav className="flex flex-col gap-1" aria-label="Mobile">
            {NAV_LINKS.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setOpen(false)}
                className="rounded-lg px-3 py-2.5 text-sm font-medium text-ink hover:bg-sand-surface"
              >
                {item.label}
              </Link>
            ))}
          </nav>
          <div className="mt-4 flex flex-col gap-2 border-t border-sand-border pt-4">
            <a
              href="/login"
              className="flex items-center justify-center gap-1.5 rounded-lg border border-sand-border bg-sand-surface px-4 py-2.5 text-sm font-semibold text-indigo"
            >
              Staff Login
              <ArrowUpRight className="h-4 w-4" />
            </a>
            <a
              href="/register"
              onClick={() => setOpen(false)}
              className="flex items-center justify-center rounded-lg bg-indigo px-4 py-2.5 text-sm font-semibold text-warm-sand"
            >
              Register Shop
            </a>
          </div>
        </div>
      )}
    </header>
  );
}
