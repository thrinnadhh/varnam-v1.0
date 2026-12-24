import Link from "next/link";
import { MessageCircle, ArrowUpRight } from "lucide-react";
import { BrandLogo } from "@/components/marketing/BrandLogo";
import { buildWhatsAppUrl, DEFAULT_DEMO_WA_MESSAGE } from "@/lib/marketing/config";

export function Footer() {
  const year = new Date().getFullYear();

  return (
    <footer className="bg-indigo-deep text-warm-sand/85">
      <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6">
        <div className="grid gap-10 md:grid-cols-4">
          <div className="md:col-span-2">
            <BrandLogo light />
            <p className="mt-4 max-w-sm text-sm leading-relaxed text-warm-sand/70">
              Multi-tenant boutique inventory, QR tagging, and counter billing
              built for Indian saree, ethnic wear, and designer boutiques.
            </p>
            <div className="mt-5 flex flex-wrap gap-3">
              <a
                href={buildWhatsAppUrl(DEFAULT_DEMO_WA_MESSAGE)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 rounded-lg border border-warm-sand/20 bg-white/5 px-3.5 py-2 text-xs font-semibold text-warm-sand transition-colors hover:bg-white/10"
              >
                <MessageCircle className="h-3.5 w-3.5 text-saffron-gold" />
                Chat on WhatsApp
              </a>
              <a
                href="/login"
                className="inline-flex items-center gap-1 rounded-lg border border-warm-sand/20 px-3.5 py-2 text-xs font-semibold text-warm-sand/90 transition-colors hover:bg-white/10"
              >
                Staff Login
                <ArrowUpRight className="h-3.5 w-3.5" />
              </a>
              <a
                href="/register"
                className="inline-flex items-center gap-1 rounded-lg bg-saffron-gold px-3.5 py-2 text-xs font-semibold text-indigo-deep transition-colors hover:opacity-90"
              >
                Register Shop
              </a>
            </div>
          </div>

          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-saffron-gold">
              Product
            </h3>
            <ul className="mt-4 space-y-2.5 text-sm text-warm-sand/75">
              <li><Link href="/#problems" className="hover:text-warm-sand">Problems Solved</Link></li>
              <li><Link href="/#roles" className="hover:text-warm-sand">4-Role Workspace</Link></li>
              <li><Link href="/#billing" className="hover:text-warm-sand">Counter Billing</Link></li>
              <li><Link href="/pricing" className="hover:text-warm-sand">Pricing</Link></li>
              <li><Link href="/register" className="hover:text-warm-sand">Book a Demo</Link></li>
            </ul>
          </div>

          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-saffron-gold">
              Company & Legal
            </h3>
            <ul className="mt-4 space-y-2.5 text-sm text-warm-sand/75">
              <li><Link href="/contact" className="hover:text-warm-sand">Contact & Support</Link></li>
              <li><Link href="/privacy" className="hover:text-warm-sand">Privacy Policy</Link></li>
              <li><Link href="/terms" className="hover:text-warm-sand">Terms of Service</Link></li>
            </ul>
          </div>
        </div>

        <div className="mt-12 flex flex-col items-start justify-between gap-3 border-t border-white/10 pt-6 text-xs text-warm-sand/55 sm:flex-row sm:items-center">
          <p>© {year} Varnam. Crafted for Indian Boutiques.</p>
          <p className="font-mono tabular-nums">Edge-deployed on Cloudflare • Multi-tenant RLS</p>
        </div>
      </div>
    </footer>
  );
}
