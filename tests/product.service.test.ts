import { test } from "node:test";
import assert from "node:assert/strict";

import {
  createProductService,
  type PublicProduct,
  type ProductRepository,
} from "../src/services/product.service.js";

import { AppError } from "../src/utils/appError.js";

import type {
  CreateProductInput,
  ProductsQuery,
  UpdateProductInput,
} from "../src/validators/product.validators.js";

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

const createRepository = (
  overrides: Partial<ProductRepository> = {}
): ProductRepository => ({
  listProducts: async () => ({
    products: [sampleProduct],
    total: 1,
  }),

  findProductById: async () => sampleProduct,

  createProduct: async (sellerId, input) => ({
    ...sampleProduct,
    sellerId,
    ...input,
  }),

  updateOwnedProduct: async (_id, _sellerId, input) => ({
    ...sampleProduct,
    ...input,
  }),

  deleteOwnedProduct: async () => true,

  ...overrides,
});

test("Lists products with pagination metadata", async () => {
  const service = createProductService(
    createRepository({
      listProducts: async () => ({
        products: [sampleProduct],
        total: 25,
      }),
    })
  );

  const result = await service.listProducts({
    page: 2,
    limit: 10,
    sort: "newest",
  });

  assert.equal(result.products.length, 1);
  assert.equal(result.pagination.page, 2);
  assert.equal(result.pagination.limit, 10);
  assert.equal(result.pagination.total, 25);
  assert.equal(result.pagination.totalPages, 3);
});

test("Passes product filters to repository", async () => {
  let receivedQuery: ProductsQuery | undefined;

  const service = createProductService(
    createRepository({
      listProducts: async (query) => {
        receivedQuery = query;

        return {
          products: [sampleProduct],
          total: 1,
        };
      },
    })
  );

  await service.listProducts({
    page: 1,
    limit: 12,
    category: "home-decor",
    minPrice: 100,
    maxPrice: 2000,
    sort: "price_asc",
  });

  assert.deepEqual(receivedQuery, {
    page: 1,
    limit: 12,
    category: "home-decor",
    minPrice: 100,
    maxPrice: 2000,
    sort: "price_asc",
  });
});

test("Returns an existing product by ID", async () => {
  const service = createProductService(
    createRepository()
  );

  const result = await service.getProduct(PRODUCT_ID);

  assert.equal(result.id, PRODUCT_ID);
  assert.equal(result.name, "Handmade Basket");
});

test("Returns 404 when product does not exist", async () => {
  const service = createProductService(
    createRepository({
      findProductById: async () => null,
    })
  );

  await assert.rejects(
    service.getProduct(PRODUCT_ID),
    (error: unknown) =>
      error instanceof AppError &&
      error.statusCode === 404
  );
});

test("Creates product using authenticated seller ID", async () => {
  let receivedSellerId = "";

  const service = createProductService(
    createRepository({
      createProduct: async (sellerId, input) => {
        receivedSellerId = sellerId;

        return {
          ...sampleProduct,
          sellerId,
          ...input,
        };
      },
    })
  );

  const input: CreateProductInput = {
    name: "New Basket",
    description: "A new handmade basket.",
    category: "home-decor",
    price: 900,
    stock: 3,
    imageUrl: "https://example.com/new-basket.jpg",
  };

  const result = await service.createProduct(
    SELLER_ID,
    input
  );

  assert.equal(receivedSellerId, SELLER_ID);
  assert.equal(result.sellerId, SELLER_ID);
  assert.equal(result.name, "New Basket");
});

test("Updates product through owner-scoped repository", async () => {
  let received: {
    productId: string;
    sellerId: string;
    input: UpdateProductInput;
  } | undefined;

  const service = createProductService(
    createRepository({
      updateOwnedProduct: async (
        productId,
        sellerId,
        input
      ) => {
        received = {
          productId,
          sellerId,
          input,
        };

        return {
          ...sampleProduct,
          ...input,
        };
      },
    })
  );

  const result = await service.updateProduct(
    PRODUCT_ID,
    SELLER_ID,
    { price: 1500 }
  );

  assert.deepEqual(received, {
    productId: PRODUCT_ID,
    sellerId: SELLER_ID,
    input: { price: 1500 },
  });

  assert.equal(result.price, 1500);
});

test("Rejects update when seller does not own product", async () => {
  const service = createProductService(
    createRepository({
      updateOwnedProduct: async () => null,
    })
  );

  await assert.rejects(
    service.updateProduct(
      PRODUCT_ID,
      OTHER_SELLER_ID,
      { price: 1500 }
    ),
    (error: unknown) =>
      error instanceof AppError &&
      error.statusCode === 404
  );
});

test("Deletes product through owner-scoped repository", async () => {
  let received: {
    productId: string;
    sellerId: string;
  } | undefined;

  const service = createProductService(
    createRepository({
      deleteOwnedProduct: async (
        productId,
        sellerId
      ) => {
        received = { productId, sellerId };
        return true;
      },
    })
  );

  await service.deleteProduct(
    PRODUCT_ID,
    SELLER_ID
  );

  assert.deepEqual(received, {
    productId: PRODUCT_ID,
    sellerId: SELLER_ID,
  });
});

test("Rejects delete when seller does not own product", async () => {
  const service = createProductService(
    createRepository({
      deleteOwnedProduct: async () => false,
    })
  );

  await assert.rejects(
    service.deleteProduct(
      PRODUCT_ID,
      OTHER_SELLER_ID
    ),
    (error: unknown) =>
      error instanceof AppError &&
      error.statusCode === 404
  );
});

test("Expires overdue orders before listing products", async () => {
  const executionOrder: string[] = [];

  const service = createProductService(
    createRepository({
      listProducts: async () => {
        executionOrder.push("list-products");

        return {
          products: [sampleProduct],
          total: 1,
        };
      },
    }),
    async () => {
      executionOrder.push("expire-orders");

      return {
        expiredCount: 2,
      };
    }
  );

  await service.listProducts({
    page: 1,
    limit: 10,
    sort: "newest",
  });

  assert.deepEqual(executionOrder, [
    "expire-orders",
    "list-products",
  ]);
});

test("Does not list products when order expiration fails", async () => {
  const expirationError = new Error(
    "Could not expire pending orders."
  );

  let listProductsCalled = false;

  const service = createProductService(
    createRepository({
      listProducts: async () => {
        listProductsCalled = true;

        return {
          products: [sampleProduct],
          total: 1,
        };
      },
    }),
    async () => {
      throw expirationError;
    }
  );

  await assert.rejects(
    service.listProducts({
      page: 1,
      limit: 10,
      sort: "newest",
    }),
    (error: unknown) => error === expirationError
  );

  assert.equal(listProductsCalled, false);
});