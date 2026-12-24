import { test } from "node:test";
import assert from "node:assert/strict";

import {
  sellerSlugParamsSchema,
  storefrontProductsQuerySchema,
  updateStorefrontSchema,
} from "../src/validators/seller-storefront.validators.js";

test("Storefront updates normalize slug and trim profile fields", () => {
  const result = updateStorefrontSchema.safeParse({
    storeName: "  Artisan Corner  ",
    slug: "  Artisan-Corner  ",
    description: "  Handmade goods created by our local artisan team.  ",
    isPublished: true,
    contactPhone: "+8801700000000",
  });

  assert.equal(result.success, true);
  if (result.success) {
    assert.equal(result.data.storeName, "Artisan Corner");
    assert.equal(result.data.slug, "artisan-corner");
    assert.equal(result.data.description, "Handmade goods created by our local artisan team.");
  }
});

test("Storefront updates accept safe HTTPS assets and clearable optional values", () => {
  const result = updateStorefrontSchema.safeParse({
    logoUrl: "https://cdn.example.test/logo.png",
    bannerUrl: null,
    location: "Dhaka, Bangladesh",
    links: {
      website: "https://artisan.example.test",
      instagram: null,
    },
  });

  assert.equal(result.success, true);
});

test("Storefront updates reject HTTP assets, invalid slugs and unknown fields", () => {
  assert.equal(
    updateStorefrontSchema.safeParse({ logoUrl: "http://cdn.example.test/logo.png" }).success,
    false
  );
  assert.equal(
    updateStorefrontSchema.safeParse({ slug: "../admin" }).success,
    false
  );
  assert.equal(
    updateStorefrontSchema.safeParse({ isPublished: true, sellerId: "507f1f77bcf86cd799439011" }).success,
    false
  );
  assert.equal(updateStorefrontSchema.safeParse({}).success, false);
});

test("Storefront descriptions and public contact details are bounded", () => {
  assert.equal(
    updateStorefrontSchema.safeParse({ description: "Too short" }).success,
    false
  );
  assert.equal(
    updateStorefrontSchema.safeParse({ contactPhone: "abc" }).success,
    false
  );
  assert.equal(
    updateStorefrontSchema.safeParse({ location: "x" }).success,
    false
  );
});

test("Public storefront slug and catalog query use safe defaults", () => {
  const slug = sellerSlugParamsSchema.safeParse({ slug: "ARTISAN-CORNER" });
  assert.equal(slug.success, true);
  if (slug.success) assert.equal(slug.data.slug, "artisan-corner");

  const query = storefrontProductsQuerySchema.safeParse({});
  assert.equal(query.success, true);
  if (query.success) {
    assert.equal(query.data.page, 1);
    assert.equal(query.data.limit, 12);
    assert.equal(query.data.sort, "newest");
  }

  assert.equal(storefrontProductsQuerySchema.safeParse({ limit: 100 }).success, false);
  assert.equal(storefrontProductsQuerySchema.safeParse({ unknown: true }).success, false);
});
