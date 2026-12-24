import "dotenv/config";

import { randomUUID } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";
import mongoose, { Types } from "mongoose";

import Product from "../src/models/product.model.js";
import SellerStorefront from "../src/models/seller-storefront.model.js";
import User from "../src/models/user.model.js";
import { sellerStorefrontService } from "../src/services/seller-storefront.service.js";
import { AppError } from "../src/utils/appError.js";

const TEST_DATABASE_NAME =
  `hms_storefront_${randomUUID().replace(/-/g, "").slice(0, 20)}`;

test(
  "Seller storefronts enforce seller ownership, unique slugs, publication visibility and public catalog scope",
  async () => {
    const mongoUri = process.env.MONGODB_TEST_URI;
    assert.ok(
      mongoUri,
      "MONGODB_TEST_URI is required. Configure it in your local .env file."
    );

    const userIds: Types.ObjectId[] = [];
    const productIds: Types.ObjectId[] = [];
    let connected = false;

    try {
      await mongoose.connect(mongoUri, {
        dbName: TEST_DATABASE_NAME,
        serverSelectionTimeoutMS: 10000,
        appName: "handmade-store-storefront-integration-tests",
      });
      connected = true;

      assert.equal(mongoose.connection.name, TEST_DATABASE_NAME);
      await Promise.all([User.init(), Product.init(), SellerStorefront.init()]);

      const runId = randomUUID();
      let sequence = 0;

      const createUser = async (role: "seller" | "customer") => {
        sequence += 1;
        const user = await User.create({
          name: `Storefront ${role} ${sequence}`,
          email: `${runId}-${sequence}@example.test`,
          role,
          isBlocked: false,
        });
        userIds.push(user._id);
        return user;
      };

      const createProduct = async (
        sellerId: Types.ObjectId,
        name: string,
        price: number
      ) => {
        const product = await Product.create({
          sellerId,
          name,
          description: "A handmade item used by storefront integration tests.",
          category: "integration-test",
          price,
          stock: 5,
          imageUrl: "https://example.test/storefront-product.jpg",
        });
        productIds.push(product._id);
        return product;
      };

      const assertAppError = async (
        callback: () => Promise<unknown>,
        statusCode: number
      ) => {
        await assert.rejects(
          callback,
          (error: unknown) =>
            error instanceof AppError && error.statusCode === statusCode
        );
      };

      const seller = await createUser("seller");
      const secondSeller = await createUser("seller");
      const customer = await createUser("customer");

      const beforeSetup = await sellerStorefrontService.getMyStorefront(
        seller._id.toString()
      );
      assert.equal(beforeSetup.storefront, null);

      const created = await sellerStorefrontService.updateMyStorefront(
        seller._id.toString(),
        {
          storeName: "Artisan Corner",
          slug: "artisan-corner",
          description: "Handmade home decor created by skilled local artisans.",
          location: "Dhaka, Bangladesh",
          contactPhone: "+8801700000000",
          logoUrl: "https://cdn.example.test/artisan-logo.png",
          links: {
            website: "https://artisan.example.test",
            instagram: "https://instagram.example.test/artisan",
          },
          isPublished: true,
        }
      );

      assert.equal(created.storeName, "Artisan Corner");
      assert.equal(created.slug, "artisan-corner");
      assert.equal(created.isPublished, true);

      // Slugs are globally unique and a failed update must preserve the other profile.
      await assertAppError(
        () =>
          sellerStorefrontService.updateMyStorefront(
            secondSeller._id.toString(),
            {
              storeName: "Another Handmade Store",
              slug: "artisan-corner",
              description: "Another independent local artisan store description.",
            }
          ),
        409
      );

      // Optional profile fields and nested links can be cleared explicitly.
      const cleared = await sellerStorefrontService.updateMyStorefront(
        seller._id.toString(),
        {
          logoUrl: null,
          links: { instagram: null },
        }
      );
      assert.equal(cleared.logoUrl, undefined);
      assert.equal(cleared.links.instagram, undefined);
      assert.equal(cleared.links.website, "https://artisan.example.test");

      // Only this seller's products appear in their public storefront.
      const expensiveProduct = await createProduct(
        seller._id,
        "Premium Jute Basket",
        1200
      );
      const affordableProduct = await createProduct(
        seller._id,
        "Small Jute Basket",
        450
      );
      await createProduct(
        secondSeller._id,
        "Different Seller Product",
        200
      );

      const publicCatalog = await sellerStorefrontService.getPublicStorefront(
        "ARTISAN-CORNER",
        { page: 1, limit: 1, sort: "price_asc" }
      );

      assert.equal(publicCatalog.seller.id, seller._id.toString());
      assert.equal(publicCatalog.seller.displayName, seller.name);
      assert.equal(
        (publicCatalog.seller as unknown as Record<string, unknown>).email,
        undefined
      );
      assert.equal(publicCatalog.storefront.storeName, "Artisan Corner");
      assert.equal(publicCatalog.products.length, 1);
      assert.equal(publicCatalog.products[0]?.id, affordableProduct._id.toString());
      assert.equal(publicCatalog.pagination.total, 2);
      assert.equal(publicCatalog.pagination.totalPages, 2);

      const secondPage = await sellerStorefrontService.getPublicStorefront(
        "artisan-corner",
        { page: 2, limit: 1, sort: "price_asc" }
      );
      assert.equal(secondPage.products[0]?.id, expensiveProduct._id.toString());

      // Hiding a storefront immediately removes it from public lookup.
      await sellerStorefrontService.updateMyStorefront(
        seller._id.toString(),
        { isPublished: false }
      );
      await assertAppError(
        () =>
          sellerStorefrontService.getPublicStorefront(
            "artisan-corner",
            { page: 1, limit: 12, sort: "newest" }
          ),
        404
      );

      // Publishing again works, but blocked sellers are still hidden.
      await sellerStorefrontService.updateMyStorefront(
        seller._id.toString(),
        { isPublished: true }
      );
      await User.updateOne({ _id: seller._id }, { $set: { isBlocked: true } });
      await assertAppError(
        () =>
          sellerStorefrontService.getPublicStorefront(
            "artisan-corner",
            { page: 1, limit: 12, sort: "newest" }
          ),
        404
      );

      // Customers cannot call seller-only service methods by supplying their own ID.
      await assertAppError(
        () =>
          sellerStorefrontService.updateMyStorefront(
            customer._id.toString(),
            { isPublished: false }
          ),
        404
      );

      console.log(
        `Seller storefront checks used isolated database: ${TEST_DATABASE_NAME}`
      );
    } finally {
      if (connected) {
        try {
          if (userIds.length > 0) {
            await SellerStorefront.deleteMany({ sellerId: { $in: userIds } });
          }
          if (productIds.length > 0) {
            await Product.deleteMany({ _id: { $in: productIds } });
          }
          if (userIds.length > 0) {
            await User.deleteMany({ _id: { $in: userIds } });
          }
        } finally {
          await mongoose.connection.dropDatabase();
          await mongoose.disconnect();
        }
      }
    }
  }
);
