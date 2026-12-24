import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import type { RequestHandler } from "express";
import request from "supertest";

import {
  createSellerStorefrontControllers,
} from "../src/controllers/seller-storefront.controller.js";
import {
  createSellerStorefrontRouter,
} from "../src/routes/seller-storefront.routes.js";
import type {
  PublicStorefrontResponse,
  SellerStorefrontService,
  StorefrontProfileResponse,
} from "../src/services/seller-storefront.service.js";
import type { UserRole } from "../src/models/user.model.js";
import { errorHandler } from "../src/middleware/error.middleware.js";

const SELLER_ID = "507f1f77bcf86cd799439011";
const PRODUCT_ID = "507f1f77bcf86cd799439012";

const profile: StorefrontProfileResponse = {
  id: "507f1f77bcf86cd799439013",
  sellerId: SELLER_ID,
  storeName: "Artisan Corner",
  slug: "artisan-corner",
  description: "Handmade goods created by our local artisan team.",
  links: { website: "https://artisan.example.test" },
  isPublished: true,
};

const publicData: PublicStorefrontResponse = {
  seller: { id: SELLER_ID, displayName: "Artisan Owner" },
  storefront: profile,
  products: [{
    id: PRODUCT_ID,
    name: "Jute Basket",
    description: "Handmade jute basket.",
    category: "home-decor",
    price: 850,
    stock: 4,
    imageUrl: "https://example.test/basket.jpg",
    ratingAverage: 4.8,
    ratingCount: 5,
  }],
  pagination: { page: 1, limit: 12, total: 1, totalPages: 1 },
};

const createTestApp = (role: UserRole | null) => {
  const calls: string[] = [];
  let receivedSlug: string | undefined;

  const service: SellerStorefrontService = {
    getMyStorefront: async () => {
      calls.push("getMine");
      return {
        seller: { id: SELLER_ID, displayName: "Artisan Owner" },
        storefront: profile,
      };
    },
    updateMyStorefront: async (_sellerId, input) => {
      calls.push("updateMine");
      return { ...profile, ...input, links: { ...profile.links, ...(input.links ?? {}) } };
    },
    getPublicStorefront: async (slug) => {
      calls.push("public");
      receivedSlug = slug;
      return publicData;
    },
  };

  const authenticate: RequestHandler = (req, _res, next) => {
    if (role) {
      req.authUser = {
        id: SELLER_ID,
        name: "Artisan Owner",
        email: "private@example.test",
        role,
      };
    }
    next();
  };

  const app = express();
  app.use(express.json());
  app.use(
    "/api/sellers",
    createSellerStorefrontRouter(
      createSellerStorefrontControllers(service),
      authenticate
    )
  );
  app.use(errorHandler);

  return { app, calls, getReceivedSlug: () => receivedSlug };
};

test("Public users can read a seller storefront and paginated product catalog", async () => {
  const { app, calls, getReceivedSlug } = createTestApp(null);
  const response = await request(app).get("/api/sellers/artisan-corner?limit=12");

  assert.equal(response.status, 200);
  assert.equal(response.body.data.storefront.storeName, "Artisan Corner");
  assert.equal(response.body.data.products[0].name, "Jute Basket");
  assert.equal(response.body.data.seller.email, undefined);
  assert.equal(response.headers["cache-control"].includes("public"), true);
  assert.equal(getReceivedSlug(), "artisan-corner");
  assert.deepEqual(calls, ["public"]);
});

test("Sellers can read and update only their own storefront", async () => {
  const { app, calls } = createTestApp("seller");
  const getResponse = await request(app).get("/api/sellers/me/storefront");
  const updateResponse = await request(app)
    .patch("/api/sellers/me/storefront")
    .send({ storeName: "New Artisan Store" });

  assert.equal(getResponse.status, 200);
  assert.equal(getResponse.body.data.storefront.slug, "artisan-corner");
  assert.equal(updateResponse.status, 200);
  assert.equal(updateResponse.body.data.storefront.storeName, "New Artisan Store");
  assert.deepEqual(calls, ["getMine", "updateMine"]);
});

test("Customers and admins cannot read or update private seller storefront settings", async () => {
  for (const role of ["customer", "admin"] as const) {
    const { app, calls } = createTestApp(role);
    const getResponse = await request(app).get("/api/sellers/me/storefront");
    const updateResponse = await request(app)
      .patch("/api/sellers/me/storefront")
      .send({ isPublished: false });

    assert.equal(getResponse.status, 403);
    assert.equal(updateResponse.status, 403);
    assert.deepEqual(calls, []);
  }
});

test("Unauthenticated users cannot manage private storefront settings", async () => {
  const { app, calls } = createTestApp(null);
  const response = await request(app)
    .patch("/api/sellers/me/storefront")
    .send({ isPublished: false });

  assert.equal(response.status, 401);
  assert.deepEqual(calls, []);
});

test("Public storefront route rejects invalid slug and query before service calls", async () => {
  const { app, calls } = createTestApp(null);
  const badSlug = await request(app).get("/api/sellers/invalid_slug!");
  const badQuery = await request(app).get("/api/sellers/artisan-corner?limit=500");

  assert.equal(badSlug.status, 400);
  assert.equal(badQuery.status, 400);
  assert.deepEqual(calls, []);
});
