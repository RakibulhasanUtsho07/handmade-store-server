import mongoose, { Types } from "mongoose";

import Product from "../models/product.model.js";
import Review from "../models/review.model.js";
import InventoryMovement from "../models/inventory-movement.model.js";
import { recordInventoryMovement } from "./inventory-ledger.service.js";
import { AppError } from "../utils/appError.js";
import { expirePendingOrders } from "./order.service.js";

import type {
  CreateProductInput,
  ProductsQuery,
  UpdateProductInput,
} from "../validators/product.validators.js";

export interface PublicProduct {
  id: string;
  sellerId: string;
  name: string;
  description: string;
  category: string;
  price: number;
  stock: number;
  imageUrl: string;
  ratingAverage?: number;
  ratingCount?: number;
}

export interface ProductsResult {
  products: PublicProduct[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface ProductRepository {
  listProducts(query: ProductsQuery): Promise<{
    products: PublicProduct[];
    total: number;
  }>;

  listOwnedProducts?(sellerId: string, query: ProductsQuery): Promise<{
    products: PublicProduct[];
    total: number;
  }>;

  findProductById(
    productId: string
  ): Promise<PublicProduct | null>;

  createProduct(
    sellerId: string,
    input: CreateProductInput
  ): Promise<PublicProduct>;

  updateOwnedProduct(
    productId: string,
    sellerId: string,
    input: UpdateProductInput
  ): Promise<PublicProduct | null>;

  deleteOwnedProduct(
    productId: string,
    sellerId: string
  ): Promise<boolean>;
}

export type ExpirePendingOrders = () => Promise<unknown>;

const toPublicProduct = (product: {
  _id: { toString(): string };
  sellerId: { toString(): string };
  name: string;
  description: string;
  category: string;
  price: number;
  stock: number;
  imageUrl: string;
  ratingAverage?: number;
  ratingCount?: number;
}): PublicProduct => ({
  id: product._id.toString(),
  sellerId: product.sellerId.toString(),
  name: product.name,
  description: product.description,
  category: product.category,
  price: product.price,
  stock: product.stock,
  imageUrl: product.imageUrl,
  ratingAverage: product.ratingAverage ?? 0,
  ratingCount: product.ratingCount ?? 0,
});

const escapeRegExp = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const productRepository: ProductRepository = {
  async listProducts(query) {
    const filter = {
      ...(query.category
        ? { category: query.category }
        : {}),

      ...(query.minPrice !== undefined ||
      query.maxPrice !== undefined
        ? {
            price: {
              ...(query.minPrice !== undefined
                ? { $gte: query.minPrice }
                : {}),

              ...(query.maxPrice !== undefined
                ? { $lte: query.maxPrice }
                : {}),
            },
          }
        : {}),

      ...(query.search
        ? {
            name: new RegExp(
              escapeRegExp(query.search),
              "i"
            ),
          }
        : {}),
    };

    const sort: Record<string, 1 | -1> =
      query.sort === "price_asc"
        ? {
            price: 1,
            _id: 1,
          }
        : query.sort === "price_desc"
          ? {
              price: -1,
              _id: 1,
            }
          : {
              createdAt: -1,
              _id: 1,
            };

    const [documents, total] = await Promise.all([
      Product.find(filter)
        .select(
          "sellerId name description category price stock imageUrl ratingAverage ratingCount"
        )
        .sort(sort)
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .lean(),

      Product.countDocuments(filter),
    ]);

    return {
      products: documents.map(toPublicProduct),
      total,
    };
  },

  async listOwnedProducts(sellerId, query) {
    const filter = {
      sellerId: new Types.ObjectId(sellerId),
      ...(query.category ? { category: query.category } : {}),
      ...(query.minPrice !== undefined || query.maxPrice !== undefined
        ? {
            price: {
              ...(query.minPrice !== undefined ? { $gte: query.minPrice } : {}),
              ...(query.maxPrice !== undefined ? { $lte: query.maxPrice } : {}),
            },
          }
        : {}),
      ...(query.search
        ? { name: new RegExp(escapeRegExp(query.search), "i") }
        : {}),
    };

    const sort: Record<string, 1 | -1> =
      query.sort === "price_asc"
        ? { price: 1, _id: 1 }
        : query.sort === "price_desc"
          ? { price: -1, _id: 1 }
          : { createdAt: -1, _id: 1 };

    const [documents, total] = await Promise.all([
      Product.find(filter)
        .select("sellerId name description category price stock imageUrl ratingAverage ratingCount")
        .sort(sort)
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .lean(),
      Product.countDocuments(filter),
    ]);

    return { products: documents.map(toPublicProduct), total };
  },

  async findProductById(productId) {
    const product = await Product.findById(productId)
      .select(
        "sellerId name description category price stock imageUrl ratingAverage ratingCount"
      )
      .lean();

    return product ? toPublicProduct(product) : null;
  },

  async createProduct(sellerId, input) {
    if (!Types.ObjectId.isValid(sellerId)) throw new AppError(401, "Authentication required.");
    const sellerObjectId = new Types.ObjectId(sellerId);
    const productId = new Types.ObjectId();
    await InventoryMovement.init();
    const session = await mongoose.startSession();
    let result: PublicProduct | null = null;
    try {
      await session.withTransaction(async () => {
        result = null;
        const products = await Product.create(
          [{ _id: productId, sellerId: sellerObjectId, ...input }],
          { session }
        );
        const createdProduct = products[0];
        if (!createdProduct) throw new Error("Product creation returned no document.");
        await recordInventoryMovement({
          productId,
          productName: createdProduct.name,
          sellerId: sellerObjectId,
          actorId: sellerObjectId,
          action: "initial_stock",
          quantityChange: input.stock,
          stockBefore: 0,
          stockAfter: input.stock,
          reason: "Initial stock recorded when the product was created.",
          eventKey: "product:" + productId + ":initial_stock",
        }, session);
        result = toPublicProduct(createdProduct);
      });
    } finally {
      await session.endSession();
    }
    if (!result) throw new Error("Product creation completed without a result.");
    return result;
  },

  async updateOwnedProduct(
    productId,
    sellerId,
    input
  ) {
    const product = await Product.findOneAndUpdate(
      {
        _id: productId,
        sellerId,
      },
      {
        $set: input,
      },
      {
        returnDocument: "after",
        runValidators: true,
      }
    ).select(
      "sellerId name description category price stock imageUrl ratingAverage ratingCount"
    );

    return product ? toPublicProduct(product) : null;
  },

  async deleteOwnedProduct(productId, sellerId) {
    const session = await mongoose.startSession();
    let deleted = false;

    try {
      await session.withTransaction(async () => {
        const product = await Product.findOne({
          _id: productId,
          sellerId,
        })
          .select("_id")
          .session(session);

        if (!product) {
          return;
        }

        const existingReview = await Review.findOne({
          productId: product._id,
        })
          .select("_id")
          .session(session);

        if (existingReview) {
          throw new AppError(
            409,
            "A product with customer reviews cannot be deleted."
          );
        }

        const result = await Product.deleteOne(
          {
            _id: product._id,
            sellerId,
          },
          {
            session,
          }
        );

        deleted = result.deletedCount === 1;
      });
    } finally {
      await session.endSession();
    }

    return deleted;
  },
};

export interface ProductService {
  listProducts(
    query: ProductsQuery
  ): Promise<ProductsResult>;

  listMyProducts?(
    sellerId: string,
    query: ProductsQuery
  ): Promise<ProductsResult>;

  getProduct(
    productId: string
  ): Promise<PublicProduct>;

  createProduct(
    sellerId: string,
    input: CreateProductInput
  ): Promise<PublicProduct>;

  updateProduct(
    productId: string,
    sellerId: string,
    input: UpdateProductInput
  ): Promise<PublicProduct>;

  deleteProduct(
    productId: string,
    sellerId: string
  ): Promise<void>;
}

export const createProductService = (
  repository: ProductRepository = productRepository,
  expireOrders: ExpirePendingOrders =
    repository === productRepository
      ? expirePendingOrders
      : async () => undefined
): ProductService => ({
  async listProducts(query) {
    // Expire overdue pending orders before reading product stock.
    // If expiration fails, do not return potentially stale stock data.
    await expireOrders();

    const { products, total } =
      await repository.listProducts(query);

    return {
      products,
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(
          total / query.limit
        ),
      },
    };
  },

  async listMyProducts(sellerId, query) {
    if (!Types.ObjectId.isValid(sellerId)) {
      throw new AppError(401, "Authentication required.");
    }
    await expireOrders();
    if (!repository.listOwnedProducts) {
      throw new AppError(501, "Seller product listing is not available.");
    }
    const { products, total } = await repository.listOwnedProducts(sellerId, query);
    return {
      products,
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  },

  async getProduct(productId) {
    const product =
      await repository.findProductById(productId);

    if (!product) {
      throw new AppError(
        404,
        "Product not found."
      );
    }

    return product;
  },

  async createProduct(sellerId, input) {
    if (!sellerId) {
      throw new AppError(
        401,
        "Authentication required."
      );
    }

    return repository.createProduct(
      sellerId,
      input
    );
  },

  async updateProduct(
    productId,
    sellerId,
    input
  ) {
    if (!sellerId) {
      throw new AppError(
        401,
        "Authentication required."
      );
    }

    const product =
      await repository.updateOwnedProduct(
        productId,
        sellerId,
        input
      );

    if (!product) {
      throw new AppError(
        404,
        "Product not found or you do not own this product."
      );
    }

    return product;
  },

  async deleteProduct(productId, sellerId) {
    if (!sellerId) {
      throw new AppError(
        401,
        "Authentication required."
      );
    }

    const deleted =
      await repository.deleteOwnedProduct(
        productId,
        sellerId
      );

    if (!deleted) {
      throw new AppError(
        404,
        "Product not found or you do not own this product."
      );
    }
  },
});

export const productService = createProductService();