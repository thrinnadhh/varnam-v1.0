import { z } from "zod";

export const stickerPresetSchema = z.enum(["50-up", "65-up", "96-up"]);

export const createBatchSchema = z.object({
  count: z.number().int().min(1).max(500),
  preset: stickerPresetSchema.optional().default("50-up"),
});

export const replaceTagSchema = z.object({
  dress_item_id: z.string().uuid(),
  new_qr_tag_id: z.string().uuid(),
  old_reason: z.enum(["lost", "damaged", "retired"]),
});

export const unclipTagsSchema = z.object({
  qr_tag_ids: z.array(z.string().uuid()).min(1).max(100),
});

export const createGroupSchema = z.object({
  group_code: z.string().trim().min(2).max(20).optional(),
  title: z.string().trim().min(2).max(120),
  category: z.string().trim().max(60).optional().nullable(),
  fabric_note: z.string().trim().max(120).optional().nullable(),
  base_price: z.number().min(0).optional().default(0),
});

export const intakePairSchema = z.object({
  group_id: z.string().uuid(),
  variant_id: z.string().uuid().optional(),
  color_label: z.string().trim().min(1).max(80),
  image_urls: z.array(z.string().min(1)).min(1),
  retail_price: z.number().min(0),
  cost_price: z.number().min(0).optional().nullable(),
  fabric_override: z.string().trim().max(120).optional().nullable(),
  hsn_code: z.string().trim().max(20).optional().nullable(),
  tax_rate: z.number().min(0).max(28).optional().default(0),
  pieces: z
    .array(
      z.object({
        qr_tag_id: z.string().uuid(),
        size_code: z.string().trim().min(1).max(16).default("FREE"),
        shelf_note: z.string().trim().max(120).optional().nullable(),
      })
    )
    .min(1)
    .max(50),
});

export const moveItemSchema = z.object({
  target_group_id: z.string().uuid(),
  variant_id: z.string().uuid(),
  dress_item_id: z.string().uuid().optional().nullable(),
});

export const checkoutItemSchema = z.object({
  dress_item_id: z.string().uuid().optional().nullable(),
  description: z.string().trim().min(1).max(160),
  size_code: z.string().trim().max(16).optional().nullable(),
  hsn_code: z.string().trim().max(20).optional().nullable(),
  qty: z.number().int().min(1).max(50).default(1),
  unit_price: z.number().min(0),
  discount_amount: z.number().min(0).default(0),
  tax_rate: z.number().min(0).max(28).default(0),
});

export const checkoutPaymentSchema = z.object({
  method: z.enum(["cash", "upi", "card", "store_credit"]),
  amount: z.number().positive(),
  reference_note: z.string().trim().max(120).optional().nullable(),
});

export const checkoutSchema = z.object({
  invoice_type: z.enum(["simple_receipt", "tax_invoice"]).optional(),
  customer_name: z.string().trim().max(120).optional().nullable(),
  customer_phone: z.string().trim().max(20).optional().nullable(),
  discount_amount: z.number().min(0).default(0),
  items: z.array(checkoutItemSchema).min(1),
  payments: z.array(checkoutPaymentSchema).min(1),
});

export const returnItemSchema = z.object({
  invoice_item_id: z.string().uuid(),
  new_qr_tag_id: z.string().uuid().optional().nullable(),
  target_group_id: z.string().uuid().optional().nullable(),
});

export const verifyPinSchema = z.object({
  pin: z.string().regex(/^\d{4}$/, "PIN must be exactly 4 digits"),
});

export const updateSettingsSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  phone: z.string().trim().max(20).optional().nullable(),
  address: z.string().trim().max(240).optional().nullable(),
  billing_mode: z.enum(["simple_receipt", "tax_invoice"]).optional(),
  gstin: z.string().trim().max(20).optional().nullable(),
  show_public_prices: z.boolean().optional(),
  new_staff_pin: z.string().regex(/^\d{4}$/).optional(),
});

export const updateItemStaffSchema = z.object({
  shelf_note: z.string().trim().max(120).optional().nullable(),
  cost_price: z.number().min(0).optional().nullable(),
  retail_price: z.number().min(0).optional(),
});
