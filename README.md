# Varnam — Boutique QR Group Inventory, Assisted Selling & Counter Billing

Mobile-first full-stack web application built for local Indian apparel boutiques using **Next.js 15+ (App Router)**, **Supabase (PostgreSQL + Auth + RLS + atomic RPCs)**, **Cloudflare R2**, **@xyflow/react**, and **pdf-lib + qrcode**.

## Key Architecture Highlights
- **Reusable Physical QR Tags (`/q/[shortToken]`):** Encodes only a 6-character unambiguous Base32 token (excludes `0, O, 1, I, L`). Active binding lives strictly on `dress_items.active_qr_tag_id` with a partial unique index.
- **Permanent Product URLs (`/v/[variantId]`):** Safe for WhatsApp shares, receipts, and future customer mobile apps even after physical tags are reassigned.
- **Unguessable Digital Receipts (`/r/[publicToken]`):** UUID-based public receipt page with 80mm thermal & A5 print styles and WhatsApp share.
- **Bulk A4 Printable QR PDFs:** `50-up` (5×10, Recommended), `65-up` (5×13, Pre-cut A4), and `96-up` (8×12, Laser/Thermal only) with guaranteed 4-module white quiet zones and bold 4-digit fallback IDs.
- **PIN-Protected Staff Handover Drawer:** Hides `cost_price`, `shelf_note`, and mutation actions when handing the phone to a customer.
- **Atomic Counter Billing (POS Lite):** Row-locked `FOR UPDATE` checkout preventing rush-hour double billing, supporting line/bill discounts, non-QR add-ons, split payments (`cash`, `upi`, `card`, `store_credit`), Simple Receipt vs GST Tax Invoice modes, and the **Post-Bill Unclip Safeguard**.

## Local Development Setup

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Configure environment variables:**
   Copy `.env.example` to `.env.local` and fill in your Supabase and Cloudflare R2 credentials:
   ```bash
   cp .env.example .env.local
   ```

3. **Apply Supabase database migrations:**
   Run the three migration files in order inside your Supabase SQL Editor (or via Supabase CLI):
   - `supabase/migrations/001_initial_schema.sql`
   - `supabase/migrations/002_rpc_functions.sql`
   - `supabase/migrations/003_rls_policies.sql`

4. **Seed your first shop & owner user:**
   Create a user in Supabase Auth, then insert a shop row and link the user in `shop_members` with role `'owner'`.

5. **Run the verification suite:**
   ```bash
   npm run test:verify
   ```

6. **Start the dev server:**
   ```bash
   npm run dev
   ```

## Deploying to Vercel
1. Push this repository to GitHub/GitLab and import it into Vercel.
2. Add all variables from `.env.example` in Vercel Project Settings → Environment Variables.
3. Deploy — Next.js App Router, API Route Handlers, and PDF generation run out of the box.
