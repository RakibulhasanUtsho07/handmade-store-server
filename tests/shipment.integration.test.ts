import "dotenv/config";

import { randomUUID } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";
import mongoose, { Types } from "mongoose";

import Order from "../src/models/order.model.js";
import Shipment from "../src/models/shipment.model.js";
import SellerFinancialLedger from "../src/models/seller-financial-ledger.model.js";
import SellerPayout from "../src/models/seller-payout.model.js";
import SellerWallet from "../src/models/seller-wallet.model.js";
import User from "../src/models/user.model.js";
import { shipmentService } from "../src/services/shipment.service.js";
import { createSellerFinanceService } from "../src/services/seller-finance.service.js";
import { AppError } from "../src/utils/appError.js";

const TEST_DATABASE_NAME =
  `hms_shipments_${randomUUID().replace(/-/g, "").slice(0, 20)}`;

test(
  "Shipment tracking enforces paid-order ownership, valid transitions and atomic delivery completion",
  async () => {
    const mongoUri = process.env.MONGODB_TEST_URI;
    assert.ok(
      mongoUri,
      "MONGODB_TEST_URI is required. Configure it in your local .env file."
    );

    const userIds: Types.ObjectId[] = [];
    const orderIds: Types.ObjectId[] = [];
    let connected = false;

    try {
      await mongoose.connect(mongoUri, {
        dbName: TEST_DATABASE_NAME,
        serverSelectionTimeoutMS: 10000,
        appName: "handmade-store-shipment-integration-tests",
      });
      connected = true;

      assert.equal(mongoose.connection.name, TEST_DATABASE_NAME);
      await Promise.all([User.init(), Order.init(), Shipment.init()]);

      const runId = randomUUID();
      let userSequence = 0;

      const createUser = async (role: "customer" | "seller") => {
        userSequence += 1;
        const user = await User.create({
          name: `Shipment ${role}`,
          email: `${runId}-${userSequence}@example.test`,
          role,
          isBlocked: false,
        });
        userIds.push(user._id);
        return user;
      };

      const createOrder = async (
        customerId: Types.ObjectId,
        sellerId: Types.ObjectId,
        status: "pending" | "approved" = "approved",
        paymentStatus: "pending" | "paid" = "paid"
      ) => {
        const orderId = new Types.ObjectId();
        const now = new Date();
        const transactionId =
          `HMS${randomUUID().replace(/-/g, "").slice(0, 24)}`;

        const order = await Order.create({
          _id: orderId,
          customerId,
          sellerId,
          items: [{
            productId: new Types.ObjectId(),
            name: "Integration Handmade Basket",
            price: 100,
            quantity: 1,
          }],
          total: 100,
          address: "Integration test address, Dhaka, Bangladesh",
          phone: "+8801700000000",
          status,
          statusHistory: [{
            status,
            actorId: sellerId,
            note: "Integration test order state.",
            at: now,
          }],
          expiresAt: new Date(now.getTime() + 60 * 60 * 1000),
          payment: {
            transactionId,
            status: paymentStatus,
            amount: 100,
            currency: "BDT",
            auditHistory: [],
          },
        });

        orderIds.push(order._id);
        return order;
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
      const customer = await createUser("customer");
      const otherSeller = await createUser("seller");
      const otherCustomer = await createUser("customer");

      const order = await createOrder(customer._id, seller._id);
      const otherOrder = await createOrder(
        otherCustomer._id,
        otherSeller._id
      );

      // Only a seller who owns a paid and approved order can create its shipment.
      const shipment = await shipmentService.createShipment(
        seller._id.toString(),
        order._id.toString(),
        {
          carrier: "Sundarban Courier",
          trackingNumber: "SD-IT-0001",
          trackingUrl: "https://tracking.example.test/SD-IT-0001",
          estimatedDeliveryAt: new Date("2030-01-10T10:00:00.000Z"),
        }
      );

      assert.equal(shipment.status, "processing");
      assert.equal(shipment.history.length, 1);
      assert.equal(shipment.orderId, order._id.toString());

      await assertAppError(
        () =>
          shipmentService.createShipment(
            seller._id.toString(),
            order._id.toString(),
            { carrier: "Courier", trackingNumber: "DUP-0001" }
          ),
        409
      );

      // A separate customer and seller cannot access another order's shipment.
      const otherShipment = await shipmentService.createShipment(
        otherSeller._id.toString(),
        otherOrder._id.toString(),
        { carrier: "Pathao Courier", trackingNumber: "PT-IT-0002" }
      );

      // A seller cannot change another seller's shipment, even with a valid order ID.
      await assertAppError(
        () =>
          shipmentService.updateShipmentStatus(
            otherSeller._id.toString(),
            order._id.toString(),
            { status: "shipped" }
          ),
        404
      );

      // Failed deliveries can be retried, but only through the permitted transition.
      await shipmentService.updateShipmentStatus(
        otherSeller._id.toString(),
        otherOrder._id.toString(),
        { status: "shipped" }
      );
      await shipmentService.updateShipmentStatus(
        otherSeller._id.toString(),
        otherOrder._id.toString(),
        { status: "delivery_failed", note: "Customer unavailable." }
      );
      const retriedShipment = await shipmentService.updateShipmentStatus(
        otherSeller._id.toString(),
        otherOrder._id.toString(),
        { status: "out_for_delivery" }
      );
      assert.equal(retriedShipment.status, "out_for_delivery");

      assert.equal(
        (await shipmentService.getShipment(
          customer._id.toString(),
          "customer",
          order._id.toString()
        )).id,
        shipment.id
      );

      await assertAppError(
        () =>
          shipmentService.getShipment(
            otherCustomer._id.toString(),
            "customer",
            order._id.toString()
          ),
        404
      );

      await assertAppError(
        () =>
          shipmentService.getShipment(
            otherSeller._id.toString(),
            "seller",
            order._id.toString()
          ),
        404
      );

      assert.equal(
        (await shipmentService.getShipment(
          otherCustomer._id.toString(),
          "customer",
          otherOrder._id.toString()
        )).id,
        otherShipment.id
      );

      assert.equal(
        (await shipmentService.getShipment(
          seller._id.toString(),
          "admin",
          order._id.toString()
        )).id,
        shipment.id
      );

      const customerList = await shipmentService.listShipments(
        customer._id.toString(),
        "customer",
        { page: 1, limit: 20 }
      );
      const sellerList = await shipmentService.listShipments(
        seller._id.toString(),
        "seller",
        { page: 1, limit: 20 }
      );
      const adminList = await shipmentService.listShipments(
        seller._id.toString(),
        "admin",
        { page: 1, limit: 20 }
      );

      assert.equal(customerList.pagination.total, 1);
      assert.equal(customerList.shipments[0]?.id, shipment.id);
      assert.equal(sellerList.pagination.total, 1);
      assert.equal(adminList.pagination.total, 2);

      // Invalid jumps are rejected without changing shipment state.
      await assertAppError(
        () =>
          shipmentService.updateShipmentStatus(
            seller._id.toString(),
            order._id.toString(),
            { status: "delivered" }
          ),
        409
      );

      const unchangedShipment = await Shipment.findById(shipment.id).lean();
      assert.ok(unchangedShipment);
      assert.equal(unchangedShipment.status, "processing");

      // Valid carrier progress; delivery completion updates the Order atomically.
      await shipmentService.updateShipmentStatus(
        seller._id.toString(),
        order._id.toString(),
        {
          status: "shipped",
          note: "Parcel handed to courier.",
          location: "Dhaka dispatch center",
        }
      );

      await shipmentService.updateShipmentStatus(
        seller._id.toString(),
        order._id.toString(),
        { status: "in_transit", location: "Gazipur hub" }
      );

      await shipmentService.updateShipmentStatus(
        seller._id.toString(),
        order._id.toString(),
        { status: "out_for_delivery", location: "Customer delivery area" }
      );

      const delivered = await shipmentService.updateShipmentStatus(
        seller._id.toString(),
        order._id.toString(),
        { status: "delivered", note: "Parcel handed to customer." }
      );

      assert.equal(delivered.status, "delivered");
      assert.equal(delivered.history.length, 5);
      assert.ok(delivered.deliveredAt);

      const completedOrder = await Order.findById(order._id).lean();
      assert.ok(completedOrder);
      assert.equal(completedOrder.status, "completed");
      assert.equal(
        completedOrder.statusHistory.at(-1)?.status,
        "completed"
      );

      // Shipment delivery is also a completion path and must credit the
      // seller exactly once in the same transaction.
      const sellerEarnings = await createSellerFinanceService().getEarnings(
        seller._id.toString()
      );
      assert.equal(sellerEarnings.availableBalance, 100);
      assert.equal(sellerEarnings.lifetimeEarnings, 100);
      const sellerLedger = await createSellerFinanceService().listLedger(
        seller._id.toString(),
        { page: 1, limit: 20 }
      );
      assert.equal(sellerLedger.pagination.total, 1);
      assert.equal(sellerLedger.entries[0]?.type, "order_earning");

      // Delivered is terminal; a repeated or reversed transition is rejected.
      await assertAppError(
        () =>
          shipmentService.updateShipmentStatus(
            seller._id.toString(),
            order._id.toString(),
            { status: "delivery_failed" }
          ),
        409
      );

      const storedShipment = await Shipment.findById(shipment.id).lean();
      assert.ok(storedShipment);
      assert.equal(storedShipment.status, "delivered");
      assert.equal(storedShipment.history.length, 5);

      // Unpaid and not-yet-approved orders cannot receive shipments.
      const unpaidOrder = await createOrder(
        customer._id,
        seller._id,
        "approved",
        "pending"
      );
      await assertAppError(
        () =>
          shipmentService.createShipment(
            seller._id.toString(),
            unpaidOrder._id.toString(),
            { carrier: "Courier", trackingNumber: "UNPAID-1" }
          ),
        404
      );

      const unapprovedOrder = await createOrder(
        customer._id,
        seller._id,
        "pending",
        "paid"
      );
      await assertAppError(
        () =>
          shipmentService.createShipment(
            seller._id.toString(),
            unapprovedOrder._id.toString(),
            { carrier: "Courier", trackingNumber: "PENDING-1" }
          ),
        409
      );

      console.log(
        `Shipment tracking checks used isolated database: ${TEST_DATABASE_NAME}`
      );
    } finally {
      if (connected) {
        try {
          await Promise.all([
            SellerFinancialLedger.deleteMany({ sellerId: { $in: userIds } }),
            SellerPayout.deleteMany({ sellerId: { $in: userIds } }),
            SellerWallet.deleteMany({ sellerId: { $in: userIds } }),
          ]);
          if (orderIds.length > 0) {
            await Shipment.deleteMany({ orderId: { $in: orderIds } });
            await Order.deleteMany({ _id: { $in: orderIds } });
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
