import { Schema, model, Types } from "mongoose";

export interface StorefrontLinksRecord {
  website?: string;
  facebook?: string;
  instagram?: string;
}

export interface SellerStorefrontRecord {
  sellerId: Types.ObjectId;
  storeName: string;
  slug: string;
  description: string;
  logoUrl?: string;
  bannerUrl?: string;
  location?: string;
  contactPhone?: string;
  shippingPolicy?: string;
  returnPolicy?: string;
  links: StorefrontLinksRecord;
  isPublished: boolean;
  createdAt?: Date;
  updatedAt?: Date;
}

const secureUrl = (value?: string): boolean => {
  if (!value) return true;
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
};

const storefrontLinksSchema = new Schema<StorefrontLinksRecord>(
  {
    website: {
      type: String,
      trim: true,
      maxlength: 500,
      validate: {
        validator: secureUrl,
        message: "Storefront links must use HTTPS.",
      },
    },
    facebook: {
      type: String,
      trim: true,
      maxlength: 500,
      validate: {
        validator: secureUrl,
        message: "Storefront links must use HTTPS.",
      },
    },
    instagram: {
      type: String,
      trim: true,
      maxlength: 500,
      validate: {
        validator: secureUrl,
        message: "Storefront links must use HTTPS.",
      },
    },
  },
  { _id: false }
);

const sellerStorefrontSchema = new Schema<SellerStorefrontRecord>(
  {
    sellerId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    storeName: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 80,
    },
    slug: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      minlength: 3,
      maxlength: 60,
      match: /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
    },
    description: {
      type: String,
      required: true,
      trim: true,
      minlength: 20,
      maxlength: 1500,
    },
    logoUrl: {
      type: String,
      trim: true,
      maxlength: 2048,
      validate: {
        validator: secureUrl,
        message: "Store logo URL must use HTTPS.",
      },
    },
    bannerUrl: {
      type: String,
      trim: true,
      maxlength: 2048,
      validate: {
        validator: secureUrl,
        message: "Store banner URL must use HTTPS.",
      },
    },
    location: {
      type: String,
      trim: true,
      maxlength: 120,
    },
    contactPhone: {
      type: String,
      trim: true,
      maxlength: 20,
    },
    shippingPolicy: {
      type: String,
      trim: true,
      maxlength: 2000,
    },
    returnPolicy: {
      type: String,
      trim: true,
      maxlength: 2000,
    },
    links: {
      type: storefrontLinksSchema,
      default: {},
    },
    isPublished: {
      type: Boolean,
      required: true,
      default: true,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

sellerStorefrontSchema.index({ sellerId: 1 }, { unique: true });
sellerStorefrontSchema.index({ slug: 1 }, { unique: true });
sellerStorefrontSchema.index({ isPublished: 1, updatedAt: -1 });

const SellerStorefront = model<SellerStorefrontRecord>(
  "SellerStorefront",
  sellerStorefrontSchema
);

export default SellerStorefront;
