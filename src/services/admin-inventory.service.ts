import { Types, type FilterQuery } from "mongoose";
import Product, { type ProductRecord } from "../models/product.model.js";
import User from "../models/user.model.js";
import type { AdminInventoryQuery } from "../validators/admin-inventory.validators.js";

interface AdminInventoryProduct {
  id: string;
  name: string;
  category: string;
  price: number;
  stock: number;
  imageUrl: string;
  seller: { id: string; name: string; email: string } | null;
  createdAt: Date | null;
}

interface InventorySummary {
  totalProducts: number;
  inStock: number;
  lowStock: number;
  outOfStock: number;
  totalUnits: number;
  stockValue: number;
}

export interface AdminInventoryResult {
  products: AdminInventoryProduct[];
  summary: InventorySummary;
  pagination: { page: number; limit: number; total: number; totalPages: number };
  lowStockThreshold: 5;
}

const emptySummary = (): InventorySummary => ({
  totalProducts: 0,
  inStock: 0,
  lowStock: 0,
  outOfStock: 0,
  totalUnits: 0,
  stockValue: 0,
});

const escapeRegExp = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const adminInventoryService = {
  async listInventory(query: AdminInventoryQuery): Promise<AdminInventoryResult> {
    const clauses: FilterQuery<ProductRecord>[] = [];

    if (query.stock === "in_stock") clauses.push({ stock: { $gt: 0 } });
    if (query.stock === "low_stock") clauses.push({ stock: { $gt: 0, $lte: 5 } });
    if (query.stock === "out_of_stock") clauses.push({ stock: 0 });
    if (query.category) clauses.push({ category: query.category.toLowerCase() });

    if (query.search) {
      const regex = new RegExp(escapeRegExp(query.search), "i");
      const matchingSellers = await User.find({
        role: "seller",
        $or: [{ name: regex }, { email: regex }],
      }).select("_id").limit(500).lean();

      clauses.push({
        $or: [
          { name: regex },
          { category: regex },
          { sellerId: { $in: matchingSellers.map((seller) => seller._id) } },
        ],
      });
    }

    const filter: FilterQuery<ProductRecord> =
      clauses.length > 0 ? { $and: clauses } : {};

    const [documents, total, summaryRows] = await Promise.all([
      Product.find(filter)
        .sort({ stock: 1, createdAt: -1, _id: -1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .lean(),
      Product.countDocuments(filter),
      Product.aggregate<InventorySummary>([
        {
          $group: {
            _id: null,
            totalProducts: { $sum: 1 },
            inStock: { $sum: { $cond: [{ $gt: ["$stock", 0] }, 1, 0] } },
            lowStock: {
              $sum: {
                $cond: [
                  { $and: [{ $gt: ["$stock", 0] }, { $lte: ["$stock", 5] }] },
                  1,
                  0,
                ],
              },
            },
            outOfStock: { $sum: { $cond: [{ $eq: ["$stock", 0] }, 1, 0] } },
            totalUnits: { $sum: "$stock" },
            stockValue: { $sum: { $multiply: ["$price", "$stock"] } },
          },
        },
        { $project: { _id: 0, totalProducts: 1, inStock: 1, lowStock: 1, outOfStock: 1, totalUnits: 1, stockValue: 1 } },
      ]),
    ]);

    const sellerIds = [...new Map(
      documents.map((product) => [product.sellerId.toString(), product.sellerId])
    ).values()];

    const sellers = sellerIds.length > 0
      ? await User.find({ _id: { $in: sellerIds } }).select("_id name email").lean()
      : [];

    const sellerById = new Map(sellers.map((seller) => [
      seller._id.toString(),
      { id: seller._id.toString(), name: seller.name, email: seller.email },
    ]));

    return {
      products: documents.map((product) => ({
        id: product._id.toString(),
        name: product.name,
        category: product.category,
        price: product.price,
        stock: product.stock,
        imageUrl: product.imageUrl,
        seller: sellerById.get(product.sellerId.toString()) ?? null,
        createdAt: (product as typeof product & { createdAt?: Date }).createdAt ?? null,
      })),
      summary: summaryRows[0]
        ? { ...summaryRows[0], stockValue: Math.round(summaryRows[0].stockValue * 100) / 100 }
        : emptySummary(),
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      },
      lowStockThreshold: 5,
    };
  },
};
