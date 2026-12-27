import "dotenv/config";

import { randomUUID } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";

import mongoose, { Types } from "mongoose";

import Cart from "../src/models/cart.model.js";
import Order from "../src/models/order.model.js";
import Product from "../src/models/product.model.js";
import User from "../src/models/user.model.js";
import { cartService } from "../src/services/cart.service.js";
import { createOrder } from "../src/services/order.service.js";
import { AppError } from "../src/utils/appError.js";

const TEST_DATABASE_NAME =
  "hms_cart_" + randomUUID().replace(/-/g, "").slice(0, 18);

const TEST_ADDRESS = "Integration Cart Address, Dhaka, Bangladesh";
const TEST_PHONE = "+8801700000000";

test("Persistent cart operations and checkout preserve stock and cart consistency", async () => {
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
      appName: "handmade-store-cart-integration-tests",
    });

    connected = true;

    assert.equal(mongoose.connection.name, TEST_DATABASE_NAME);

    await Promise.all([
      Cart.init(),
      Order.init(),
      Product.init(),
      User.init(),
    ]);

    const runId = randomUUID();
    let sequence = 0;

    const createTestUser = async (
      role: "customer" | "seller"
    ) => {
      sequence += 1;
      const user = await User.create({
        name: "Cart Integration " + role,
        email: runId + "-" + sequence + "@example.test",
        role,
        isBlocked: false,
      });
      userIds.push(user._id);
      return user;
    };

    const createTestProduct = async (
      sellerId: Types.ObjectId,
      stock: number,
      price = 125.5
    ) => {
      const product = await Product.create({
        sellerId,
        name: "Cart Integration Product " + (productIds.length + 1),
        description: "Temporary cart integration test product.",
        category: "integration-test",
        price,
        stock,
        imageUrl: "https://example.com/cart-product.jpg",
      });
      productIds.push(product._id);
      return product;
    };

    const getStock = async (productId: Types.ObjectId) => {
      const product = await Product.findById(productId)
        .select("stock")
        .lean();
      assert.ok(product);
      return product.stock;
    };

    const assertAppError = (statusCode: number) => (error: unknown) =>
      error instanceof AppError && error.statusCode === statusCode;

    const sellerA = await createTestUser("seller");
    const sellerB = await createTestUser("seller");
    const customer = await createTestUser("customer");
    const otherCustomer = await createTestUser("customer");

    const mainProduct = await createTestProduct(sellerA._id, 5);
    const otherSellerProduct = await createTestProduct(sellerB._id, 5);

    // Add increments an existing line; update replaces its quantity.
    let cart = await cartService.addItem(
      customer._id.toString(),
      { productId: mainProduct._id.toString(), quantity: 2 }
    );

    assert.equal(cart.itemCount, 2);
    assert.equal(cart.subtotal, 251);
    assert.equal(cart.items[0]?.availability, "available");

    cart = await cartService.addItem(
      customer._id.toString(),
      { productId: mainProduct._id.toString(), quantity: 1 }
    );

    assert.equal(cart.items[0]?.quantity, 3);

    cart = await cartService.updateItem(
      customer._id.toString(),
      mainProduct._id.toString(),
      { quantity: 2 }
    );

    assert.equal(cart.items[0]?.quantity, 2);
    assert.equal(cart.subtotal, 251);

    await assert.rejects(
      () =>
        cartService.updateItem(
          customer._id.toString(),
          mainProduct._id.toString(),
          { quantity: 6 }
        ),
      assertAppError(409)
    );

    await assert.rejects(
      () =>
        cartService.addItem(
          customer._id.toString(),
          { productId: otherSellerProduct._id.toString(), quantity: 1 }
        ),
      assertAppError(409)
    );

    // Removing the final line leaves a valid empty cart.
    cart = await cartService.removeItem(
      customer._id.toString(),
      mainProduct._id.toString()
    );

    assert.equal(cart.itemCount, 0);
    assert.equal(cart.subtotal, 0);

    await assert.rejects(
      () =>
        cartService.checkout(customer._id.toString(), {
          address: TEST_ADDRESS,
          phone: TEST_PHONE,
        }),
      assertAppError(409)
    );

    // Checkout creates the order, reserves stock and clears the cart
    // in the same MongoDB transaction.
    cart = await cartService.addItem(
      customer._id.toString(),
      { productId: mainProduct._id.toString(), quantity: 2 }
    );

    const order = await cartService.checkout(
      customer._id.toString(),
      {
        address: TEST_ADDRESS,
        phone: TEST_PHONE,
      }
    );

    assert.equal(order.total, 251);
    assert.equal(order.items[0]?.quantity, 2);
    assert.equal(await getStock(mainProduct._id), 3);
    assert.equal(
      await Cart.countDocuments({ customerId: customer._id }),
      0
    );

    // Legacy imports can leave sellerId as Extended JSON instead of BSON
    // ObjectId. Checkout must normalize and repair it without failing stock
    // reservation or writing malformed IDs to the order/ledger.
    const legacySellerIdProduct = await createTestProduct(sellerA._id, 4, 40);

    await Product.collection.updateOne(
      { _id: legacySellerIdProduct._id },
      {
        $set: {
          sellerId: {
            $oid: sellerA._id.toHexString(),
          } as unknown as Types.ObjectId,
        },
      }
    );

    await cartService.addItem(
      customer._id.toString(),
      { productId: legacySellerIdProduct._id.toString(), quantity: 1 }
    );

    const sameSellerProduct = await createTestProduct(sellerA._id, 4, 25);
    const cartWithLegacySellerId = await cartService.addItem(
      customer._id.toString(),
      { productId: sameSellerProduct._id.toString(), quantity: 1 }
    );

    assert.equal(cartWithLegacySellerId.itemCount, 2);

    const legacySellerIdOrder = await cartService.checkout(
      customer._id.toString(),
      {
        address: TEST_ADDRESS,
        phone: TEST_PHONE,
      }
    );

    assert.equal(legacySellerIdOrder.sellerId, sellerA._id.toHexString());

    const repairedLegacyProduct = await Product.findById(
      legacySellerIdProduct._id
    ).lean();

    assert.ok(repairedLegacyProduct);
    assert.ok(repairedLegacyProduct.sellerId.equals(sellerA._id));
    assert.equal(repairedLegacyProduct.stock, 3);

    await assert.rejects(
      () =>
        cartService.checkout(customer._id.toString(), {
          address: TEST_ADDRESS,
          phone: TEST_PHONE,
        }),
      assertAppError(409)
    );

    // If inventory changes after adding to the cart, checkout fails
    // without deleting the cart or creating an order.
    const stockRaceProduct = await createTestProduct(sellerA._id, 3, 90);
    await cartService.addItem(
      customer._id.toString(),
      { productId: stockRaceProduct._id.toString(), quantity: 2 }
    );

    await Product.updateOne(
      { _id: stockRaceProduct._id },
      { $set: { stock: 1 } }
    );

    const ordersBeforeStockFailure = await Order.countDocuments({
      customerId: customer._id,
    });

    await assert.rejects(
      () =>
        cartService.checkout(customer._id.toString(), {
          address: TEST_ADDRESS,
          phone: TEST_PHONE,
        }),
      assertAppError(409)
    );

    assert.equal(await getStock(stockRaceProduct._id), 1);
    assert.equal(
      await Order.countDocuments({ customerId: customer._id }),
      ordersBeforeStockFailure
    );

    const retainedCart = await Cart.findOne({
      customerId: customer._id,
    }).lean();

    assert.ok(retainedCart);
    assert.equal(retainedCart.items.length, 1);

    // A cart revision change between read and checkout aborts the
    // order transaction and rolls back stock reservation.
    await Cart.updateOne(
      { customerId: customer._id },
      { $inc: { revision: 1 } }
    );

    const staleRevision = retainedCart.revision;
    const ordersBeforeRevisionFailure = await Order.countDocuments({
      customerId: customer._id,
    });

    await assert.rejects(
      () =>
        createOrder(
          customer._id.toString(),
          {
            items: retainedCart.items.map((item) => ({
              productId: item.productId.toString(),
              quantity: item.quantity,
            })),
            address: TEST_ADDRESS,
            phone: TEST_PHONE,
          },
          { cartRevision: staleRevision }
        ),
      assertAppError(409)
    );

    assert.equal(await getStock(stockRaceProduct._id), 1);
    assert.equal(
      await Order.countDocuments({ customerId: customer._id }),
      ordersBeforeRevisionFailure
    );

    // Deleted products remain visible as unavailable cart lines and
    // block checkout until the customer removes them.
    const deletedProduct = await createTestProduct(sellerA._id, 2, 70);

    await cartService.clearCart(customer._id.toString());
    await cartService.addItem(
      customer._id.toString(),
      { productId: deletedProduct._id.toString(), quantity: 1 }
    );

    await Product.deleteOne({ _id: deletedProduct._id });

    const unavailableCart = await cartService.getCart(
      customer._id.toString()
    );

    assert.equal(unavailableCart.items[0]?.availability, "unavailable");
    assert.equal(unavailableCart.items[0]?.product, null);

    await assert.rejects(
      () =>
        cartService.checkout(customer._id.toString(), {
          address: TEST_ADDRESS,
          phone: TEST_PHONE,
        }),
      assertAppError(404)
    );

    // Carts are isolated by customer.
    const otherCart = await cartService.getCart(
      otherCustomer._id.toString()
    );

    assert.equal(otherCart.itemCount, 0);
    assert.equal(otherCart.items.length, 0);
  } finally {
    if (connected) {
      await Promise.all([
        Cart.deleteMany({ customerId: { $in: userIds } }),
        Order.deleteMany({ customerId: { $in: userIds } }),
        Product.deleteMany({ _id: { $in: productIds } }),
        User.deleteMany({ _id: { $in: userIds } }),
      ]);

      await mongoose.disconnect();
    }
  }
});
