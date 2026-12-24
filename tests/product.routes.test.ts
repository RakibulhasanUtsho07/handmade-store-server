import { test } from "node:test";
import assert from "node:assert/strict";

import express from "express";
import type { RequestHandler } from "express";
import request from "supertest";

import {
  createProductControllers,
} from "../src/controllers/product.controller.js";

import {
  createProductRouter,
} from "../src/routes/product.routes.js";

import type {
  ProductService,
  PublicProduct,
} from "../src/services/product.service.js";

import type {
  UserRole,
} from "../src/models/user.model.js";

import type {
  ProductsQuery,
} from "../src/validators/product.validators.js";

import { AppError } from "../src/utils/appError.js";
import { errorHandler } from "../src/middleware/error.middleware.js";

const SELLER_ID = "507f1f77bcf86cd799439011";
const OTHER_SELLER_ID = "507f1f77bcf86cd799439012";
const PRODUCT_ID = "507f1f77bcf86cd799439013";

const sampleProduct: PublicProduct = {
  id: PRODUCT_ID,
  sellerId: SELLER_ID,
  name: "Handmade Basket",
  description: "A handmade woven basket.",
  category: "home-decor",
  price: 1200,
  stock: 5,
  imageUrl: "https://example.com/basket.jpg",
};

const validInput = {
  name: "New Handmade Basket",
  description: "A newly created handmade basket.",
  category: "home-decor",
  price: 900,
  stock: 3,
  imageUrl: "https://example.com/new-basket.jpg",
};

const createTestApp = (
  role: UserRole | null,
  actorId = SELLER_ID
) => {
  const state: {
    listQuery?: ProductsQuery;
    requestedProductId?: string;
    createdBy?: string;
    updated?: {
      productId: string;
      sellerId: string;
    };
    deleted?: {
      productId: string;
      sellerId: string;
    };
  } = {};

  const service: ProductService = {
    listProducts: async (query) => {
      state.listQuery = query;

      return {
        products: [sampleProduct],
        pagination: {
          page: query.page,
          limit: query.limit,
          total: 1,
          totalPages: 1,
        },
      };
    },

    getProduct: async (productId) => {
      state.requestedProductId = productId;

      if (productId !== PRODUCT_ID) {
        throw new AppError(404, "Product not found.");
      }

      return sampleProduct;
    },

    createProduct: async (sellerId, input) => {
      state.createdBy = sellerId;

      return {
        ...sampleProduct,
        sellerId,
        ...input,
      };
    },

    updateProduct: async (
      productId,
      sellerId,
      input
    ) => {
      state.updated = {
        productId,
        sellerId,
      };

      if (
        productId !== PRODUCT_ID ||
        sellerId !== SELLER_ID
      ) {
        throw new AppError(
          404,
          "Product not found or you do not own this product."
        );
      }

      return {
        ...sampleProduct,
        ...input,
      };
    },

    deleteProduct: async (
      productId,
      sellerId
    ) => {
      state.deleted = {
        productId,
        sellerId,
      };

      if (
        productId !== PRODUCT_ID ||
        sellerId !== SELLER_ID
      ) {
        throw new AppError(
          404,
          "Product not found or you do not own this product."
        );
      }
    },
  };

  const authenticate: RequestHandler = (
    req,
    _res,
    next
  ) => {
    if (role) {
      req.authUser = {
        id: actorId,
        name: "Test User",
        email: "test@example.com",
        role,
      };
    }

    next();
  };

  const controllers =
    createProductControllers(service);

  const app = express();

  app.use(express.json());

  app.use(
    "/api/products",
    createProductRouter(
      controllers,
      authenticate
    )
  );

  app.use(errorHandler);

  return { app, state };
};

test("Public users can list products", async () => {
  const { app, state } = createTestApp(null);

  const response = await request(app)
    .get("/api/products");

  assert.equal(response.status, 200);
  assert.equal(response.body.success, true);
  assert.equal(
    response.body.data.products[0].name,
    "Handmade Basket"
  );
  assert.equal(state.listQuery?.page, 1);
});

test("Public users can filter and sort products", async () => {
  const { app, state } = createTestApp(null);

  const response = await request(app)
    .get(
      "/api/products?category=HOME-DECOR&minPrice=100&maxPrice=2000&sort=price_asc"
    );

  assert.equal(response.status, 200);

  assert.deepEqual(state.listQuery, {
    page: 1,
    limit: 12,
    category: "home-decor",
    minPrice: 100,
    maxPrice: 2000,
    sort: "price_asc",
  });
});

test("Public users can view product details", async () => {
  const { app, state } = createTestApp(null);

  const response = await request(app)
    .get(`/api/products/${PRODUCT_ID}`);

  assert.equal(response.status, 200);
  assert.equal(
    response.body.data.product.id,
    PRODUCT_ID
  );
  assert.equal(
    state.requestedProductId,
    PRODUCT_ID
  );
});

test("Sellers can create products", async () => {
  const { app, state } = createTestApp("seller");

  const response = await request(app)
    .post("/api/products")
    .send(validInput);

  assert.equal(response.status, 201);
  assert.equal(response.body.success, true);
  assert.equal(state.createdBy, SELLER_ID);
  assert.equal(
    response.body.data.product.sellerId,
    SELLER_ID
  );
});

test("Customers cannot create products", async () => {
  const { app, state } = createTestApp("customer");

  const response = await request(app)
    .post("/api/products")
    .send(validInput);

  assert.equal(response.status, 403);
  assert.equal(state.createdBy, undefined);
});

test("Unauthenticated users cannot create products", async () => {
  const { app, state } = createTestApp(null);

  const response = await request(app)
    .post("/api/products")
    .send(validInput);

  assert.equal(response.status, 401);
  assert.equal(state.createdBy, undefined);
});

test("Client cannot choose product seller ID", async () => {
  const { app, state } = createTestApp("seller");

  const response = await request(app)
    .post("/api/products")
    .send({
      ...validInput,
      sellerId: OTHER_SELLER_ID,
    });

  assert.equal(response.status, 400);
  assert.equal(state.createdBy, undefined);
});

test("Seller can update their own product", async () => {
  const { app, state } = createTestApp("seller");

  const response = await request(app)
    .patch(`/api/products/${PRODUCT_ID}`)
    .send({
      price: 1500,
    });

  assert.equal(response.status, 200);
  assert.equal(
    response.body.data.product.price,
    1500
  );

  assert.deepEqual(state.updated, {
    productId: PRODUCT_ID,
    sellerId: SELLER_ID,
  });
});

test("Seller cannot update another seller's product", async () => {
  const { app } = createTestApp(
    "seller",
    OTHER_SELLER_ID
  );

  const response = await request(app)
    .patch(`/api/products/${PRODUCT_ID}`)
    .send({
      price: 1500,
    });

  assert.equal(response.status, 404);
});

test("Seller can delete their own product", async () => {
  const { app, state } = createTestApp("seller");

  const response = await request(app)
    .delete(`/api/products/${PRODUCT_ID}`);

  assert.equal(response.status, 200);
  assert.equal(response.body.success, true);

  assert.deepEqual(state.deleted, {
    productId: PRODUCT_ID,
    sellerId: SELLER_ID,
  });
});

test("Seller cannot delete another seller's product", async () => {
  const { app } = createTestApp(
    "seller",
    OTHER_SELLER_ID
  );

  const response = await request(app)
    .delete(`/api/products/${PRODUCT_ID}`);

  assert.equal(response.status, 404);
});

test("Rejects invalid product listing query", async () => {
  const { app } = createTestApp(null);

  const response = await request(app)
    .get("/api/products?minPrice=500&maxPrice=100");

  assert.equal(response.status, 400);
});

test("Rejects malformed product IDs", async () => {
  const { app } = createTestApp(null);

  const response = await request(app)
    .get("/api/products/not-an-id");

  assert.equal(response.status, 400);
});

test("Rejects invalid product creation data", async () => {
  const { app, state } = createTestApp("seller");

  const response = await request(app)
    .post("/api/products")
    .send({
      name: "Invalid Product",
      price: -50,
    });

  assert.equal(response.status, 400);
  assert.equal(state.createdBy, undefined);
});