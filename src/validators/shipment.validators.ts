import { z } from "zod";
import { SHIPMENT_STATUSES } from "../models/shipment.model.js";

export const shipmentOrderParamsSchema = z
  .object({
    orderId: z
      .string()
      .regex(/^[0-9a-fA-F]{24}$/, "Invalid order ID.")
      .transform((value) => value.toLowerCase()),
  })
  .strict();

export type ShipmentOrderParams = z.infer<typeof shipmentOrderParamsSchema>;

export const createShipmentSchema = z
  .object({
    carrier: z.string().trim().min(2).max(60),
    trackingNumber: z.string().trim().min(2).max(100),
    trackingUrl: z
      .string()
      .trim()
      .url()
      .refine((value) => {
        try {
          return new URL(value).protocol === "https:";
        } catch {
          return false;
        }
      }, "Tracking URL must use HTTPS.")
      .optional(),
    estimatedDeliveryAt: z
      .string()
      .datetime({ offset: true })
      .transform((value) => new Date(value))
      .optional(),
  })
  .strict();

export type CreateShipmentInput = z.infer<typeof createShipmentSchema>;

export const updateShipmentStatusSchema = z
  .object({
    status: z.enum([
      "shipped",
      "in_transit",
      "out_for_delivery",
      "delivered",
      "delivery_failed",
      "returned",
    ]),
    note: z.string().trim().min(3).max(300).optional(),
    location: z.string().trim().min(2).max(120).optional(),
  })
  .strict();

export type UpdateShipmentStatusInput = z.infer<
  typeof updateShipmentStatusSchema
>;

export const shipmentsQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    status: z.enum(SHIPMENT_STATUSES).optional(),
  })
  .strict();

export type ShipmentsQuery = z.infer<typeof shipmentsQuerySchema>;
