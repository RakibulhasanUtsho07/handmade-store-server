import { Types } from "mongoose";

import Cart from "../models/cart.model.js";
import Product from "../models/product.model.js";
import { AppError } from "../utils/appError.js";
import {
  createOrder,
  expirePendingOrders,
  toProductSellerObjectId,
  type OrderResponse,
} from "./order.service.js";

import type {
  AddCartItemInput,
  CartCheckoutInput,
  UpdateCartItemInput,
} from "../validators/cart.validators.js";

const MAX_CART_PRODUCTS = 20;
const MAX_ITEM_QUANTITY = 1000;

export interface CartProductSnapshot {
  id: string;
  name: string;
  category: string;
  price: number;
  stock: number;
  imageUrl: string;
}

export interface CartItemResponse {
  productId: string;
  quantity: number;
  availability: "available" | "insufficient_stock" | "unavailable";
  product: CartProductSnapshot | null;
}

export interface CartResponse {
  items: CartItemResponse[];
  itemCount: number;
  subtotal: number;
  currency: "BDT";
  revision: number;
}

export interface CartService {
  getCart(customerId: string): Promise<CartResponse>;
  addItem(customerId: string, input: AddCartItemInput): Promise<CartResponse>;
  updateItem(
    customerId: string,
    productId: string,
    input: UpdateCartItemInput
  ): Promise<CartResponse>;
  removeItem(customerId: string, productId: string): Promise<CartResponse>;
  clearCart(customerId: string): Promise<CartResponse>;
  checkout(customerId: string, input: CartCheckoutInput): Promise<OrderResponse>;
}

const toCustomerObjectId = (customerId: string): Types.ObjectId => {
  if (!Types.ObjectId.isValid(customerId)) {
    throw new AppError(401, "Authentication required.");
  }

  return new Types.ObjectId(customerId);
};

const emptyCart = (revision = 0): CartResponse => ({
  items: [],
  itemCount: 0,
  subtotal: 0,
  currency: "BDT",
  revision,
});

const getOrCreateCart = async (customerId: Types.ObjectId) => {
  await Cart.init();

  await Cart.updateOne(
    { customerId },
    {
      $setOnInsert: {
        customerId,
        items: [],
        revision: 0,
      },
    },
    { upsert: true }
  );

  const cart = await Cart.findOne({ customerId });

  if (!cart) {
    throw new Error("Cart could not be created.");
  }

  return cart;
};

const buildCartResponse = async (
  items: Array<{ productId: Types.ObjectId; quantity: number }>,
  revision: number
): Promise<CartResponse> => {
  if (items.length === 0) {
    return emptyCart(revision);
  }

  const productIds = items.map((item) => item.productId);
  const products = await Product.find({
    _id: { $in: productIds },
  })
    .select("_id name category price stock imageUrl")
    .lean();

  const productsById = new Map(
    products.map((product) => [product._id.toString(), product])
  );

  let itemCount = 0;
  let subtotalPaisa = 0;

  const responseItems: CartItemResponse[] = items.map((item) => {
    itemCount += item.quantity;

    const productId = item.productId.toString();
    const product = productsById.get(productId);

    if (!product) {
      return {
        productId,
        quantity: item.quantity,
        availability: "unavailable",
        product: null,
      };
    }

    const lineTotalPaisa = Math.round(product.price * 100) * item.quantity;

    if (!Number.isSafeInteger(lineTotalPaisa)) {
      throw new AppError(409, "Cart amount is too large.");
    }

    subtotalPaisa += lineTotalPaisa;

    if (!Number.isSafeInteger(subtotalPaisa)) {
      throw new AppError(409, "Cart amount is too large.");
    }

    return {
      productId,
      quantity: item.quantity,
      availability:
        product.stock >= item.quantity
          ? "available"
          : "insufficient_stock",
      product: {
        id: productId,
        name: product.name,
        category: product.category,
        price: product.price,
        stock: product.stock,
        imageUrl: product.imageUrl,
      },
    };
  });

  if (!Number.isSafeInteger(itemCount)) {
    throw new AppError(409, "Cart quantity is too large.");
  }

  return {
    items: responseItems,
    itemCount,
    subtotal: subtotalPaisa / 100,
    currency: "BDT",
    revision,
  };
};

const getCartDocument = async (customerId: Types.ObjectId) => {
  return Cart.findOne({ customerId });
};

const assertCartSeller = async (
  cartItems: Array<{ productId: Types.ObjectId; quantity: number }>,
  sellerId: Types.ObjectId
): Promise<void> => {
  if (cartItems.length === 0) {
    return;
  }

  const existingProducts = await Product.find({
    _id: { $in: cartItems.map((item) => item.productId) },
  })
    .select("_id sellerId")
    .lean();

  if (existingProducts.length !== cartItems.length) {
    throw new AppError(
      409,
      "Your cart contains an unavailable product. Remove it before adding another product."
    );
  }

  const normalizedSellerId = toProductSellerObjectId(sellerId);
  const hasDifferentSeller = existingProducts.some((product) => {
    const existingSellerId = toProductSellerObjectId(product.sellerId);
    return !existingSellerId.equals(normalizedSellerId);
  });

  if (hasDifferentSeller) {
    throw new AppError(
      409,
      "Your cart can contain products from only one seller."
    );
  }
};

const saveCartItems = async (
  customerId: Types.ObjectId,
  revision: number,
  items: Array<{ productId: Types.ObjectId; quantity: number }>
): Promise<CartResponse> => {
  const updated = await Cart.findOneAndUpdate(
    {
      customerId,
      revision,
    },
    {
      $set: { items },
      $inc: { revision: 1 },
    },
    {
      returnDocument: "after",
      runValidators: true,
    }
  );

  if (!updated) {
    throw new AppError(
      409,
      "Your cart changed while this request was being processed. Refresh the cart and try again."
    );
  }

  return buildCartResponse(updated.items, updated.revision);
};

export const createCartService = (): CartService => ({
  async getCart(customerId) {
    const customerObjectId = toCustomerObjectId(customerId);

    await expirePendingOrders();

    const cart = await getCartDocument(customerObjectId);

    if (!cart) {
      return emptyCart();
    }

    return buildCartResponse(cart.items, cart.revision);
  },

  async addItem(customerId, input) {
    const customerObjectId = toCustomerObjectId(customerId);

    await expirePendingOrders();

    const product = await Product.findById(input.productId)
      .select("_id sellerId stock")
      .lean();

    if (!product) {
      throw new AppError(404, "Product not found.");
    }

    if (product.stock < input.quantity) {
      throw new AppError(409, "Requested quantity is not available.");
    }

    const cart = await getOrCreateCart(customerObjectId);

    await assertCartSeller(cart.items, product.sellerId);

    const nextItems = cart.items.map((item) => ({
      productId: item.productId,
      quantity: item.quantity,
    }));

    const existingIndex = nextItems.findIndex((item) =>
      item.productId.equals(product._id)
    );

    if (existingIndex >= 0) {
      const existing = nextItems[existingIndex];

      if (!existing) {
        throw new Error("Cart item index is inconsistent.");
      }

      const nextQuantity = existing.quantity + input.quantity;

      if (
        nextQuantity > MAX_ITEM_QUANTITY ||
        nextQuantity > product.stock
      ) {
        throw new AppError(
          409,
          "The requested cart quantity exceeds available stock."
        );
      }

      nextItems[existingIndex] = {
        productId: existing.productId,
        quantity: nextQuantity,
      };
    } else {
      if (nextItems.length >= MAX_CART_PRODUCTS) {
        throw new AppError(
          409,
          "A cart cannot contain more than 20 products."
        );
      }

      nextItems.push({
        productId: product._id,
        quantity: input.quantity,
      });
    }

    return saveCartItems(customerObjectId, cart.revision, nextItems);
  },

  async updateItem(customerId, productId, input) {
    const customerObjectId = toCustomerObjectId(customerId);

    await expirePendingOrders();

    const cart = await getCartDocument(customerObjectId);

    if (!cart) {
      throw new AppError(404, "Cart item not found.");
    }

    const existingIndex = cart.items.findIndex(
      (item) => item.productId.toString() === productId
    );

    if (existingIndex < 0) {
      throw new AppError(404, "Cart item not found.");
    }

    const product = await Product.findById(productId)
      .select("_id stock")
      .lean();

    if (!product) {
      throw new AppError(
        409,
        "This product is no longer available. Remove it from your cart."
      );
    }

    if (input.quantity > product.stock) {
      throw new AppError(409, "Requested quantity is not available.");
    }

    const nextItems = cart.items.map((item) => ({
      productId: item.productId,
      quantity: item.quantity,
    }));

    const existing = nextItems[existingIndex];

    if (!existing) {
      throw new Error("Cart item index is inconsistent.");
    }

    nextItems[existingIndex] = {
      productId: existing.productId,
      quantity: input.quantity,
    };

    return saveCartItems(customerObjectId, cart.revision, nextItems);
  },

  async removeItem(customerId, productId) {
    const customerObjectId = toCustomerObjectId(customerId);
    const cart = await getCartDocument(customerObjectId);

    if (!cart) {
      throw new AppError(404, "Cart item not found.");
    }

    const nextItems = cart.items
      .filter((item) => item.productId.toString() !== productId)
      .map((item) => ({
        productId: item.productId,
        quantity: item.quantity,
      }));

    if (nextItems.length === cart.items.length) {
      throw new AppError(404, "Cart item not found.");
    }

    return saveCartItems(customerObjectId, cart.revision, nextItems);
  },

  async clearCart(customerId) {
    const customerObjectId = toCustomerObjectId(customerId);
    const cart = await getCartDocument(customerObjectId);

    if (!cart || cart.items.length === 0) {
      return emptyCart(cart?.revision ?? 0);
    }

    return saveCartItems(customerObjectId, cart.revision, []);
  },

  async checkout(customerId, input) {
    const customerObjectId = toCustomerObjectId(customerId);
    const cart = await Cart.findOne({ customerId: customerObjectId }).lean();

    if (!cart || cart.items.length === 0) {
      throw new AppError(409, "Your cart is empty.");
    }

    return createOrder(
      customerId,
      {
        items: cart.items.map((item) => ({
          productId: item.productId.toString(),
          quantity: item.quantity,
        })),
        address: input.address,
        phone: input.phone,
      },
      {
        cartRevision: cart.revision,
      }
    );
  },
});

export const cartService = createCartService();
