import { Navbar } from "@/components/marketing/Navbar";
import { Footer } from "@/components/marketing/Footer";
import { MobileStickyBar } from "@/components/marketing/MobileStickyBar";

export function MarketingShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-warm-sand text-ink">
      <Navbar />
      <main className="flex-1">{children}</main>
      <Footer />
      <MobileStickyBar />
    </div>
  );
}
