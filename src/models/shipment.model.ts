import { Schema, model, Types } from "mongoose";

export const SHIPMENT_STATUSES = [
  "processing",
  "shipped",
  "in_transit",
  "out_for_delivery",
  "delivered",
  "delivery_failed",
  "returned",
] as const;

export type ShipmentStatus = (typeof SHIPMENT_STATUSES)[number];

export interface ShipmentEventRecord {
  status: ShipmentStatus;
  note: string;
  location?: string;
  actorId: Types.ObjectId;
  at: Date;
}

export interface ShipmentRecord {
  orderId: Types.ObjectId;
  customerId: Types.ObjectId;
  sellerId: Types.ObjectId;
  carrier: string;
  trackingNumber: string;
  trackingUrl?: string;
  estimatedDeliveryAt?: Date;
  status: ShipmentStatus;
  history: ShipmentEventRecord[];
  createdBy: Types.ObjectId;
  deliveredAt?: Date;
  createdAt?: Date;
  updatedAt?: Date;
}

const shipmentEventSchema = new Schema<ShipmentEventRecord>(
  {
    status: {
      type: String,
      enum: [...SHIPMENT_STATUSES],
      required: true,
    },
    note: {
      type: String,
      required: true,
      trim: true,
      minlength: 3,
      maxlength: 300,
    },
    location: {
      type: String,
      trim: true,
      maxlength: 120,
    },
    actorId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    at: {
      type: Date,
      required: true,
    },
  },
  { _id: false }
);

const shipmentSchema = new Schema<ShipmentRecord>(
  {
    orderId: {
      type: Schema.Types.ObjectId,
      ref: "Order",
      required: true,
    },
    customerId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    sellerId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    carrier: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 60,
    },
    trackingNumber: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 100,
    },
    trackingUrl: {
      type: String,
      trim: true,
      maxlength: 2048,
      validate: {
        validator: (value?: string) => {
          if (!value) return true;
          try {
            return new URL(value).protocol === "https:";
          } catch {
            return false;
          }
        },
        message: "Tracking URL must use HTTPS.",
      },
    },
    estimatedDeliveryAt: {
      type: Date,
    },
    status: {
      type: String,
      enum: [...SHIPMENT_STATUSES],
      required: true,
      default: "processing",
    },
    history: {
      type: [shipmentEventSchema],
      required: true,
      default: [],
    },
    createdBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    deliveredAt: {
      type: Date,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

shipmentSchema.index({ orderId: 1 }, { unique: true });
shipmentSchema.index({ sellerId: 1, createdAt: -1, _id: -1 });
shipmentSchema.index({ customerId: 1, createdAt: -1, _id: -1 });
shipmentSchema.index({ status: 1, createdAt: -1 });

const Shipment = model<ShipmentRecord>("Shipment", shipmentSchema);

export default Shipment;
