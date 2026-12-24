import mongoose, { Types, type QueryFilter } from "mongoose";
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import { env } from "../config/env.js";

import Order from "../models/order.model.js";
import type { OrderRecord } from "../models/order.model.js";
import SellerWallet from "../models/seller-wallet.model.js";
import SellerFinancialLedger from "../models/seller-financial-ledger.model.js";
import SellerPayout from "../models/seller-payout.model.js";
import User from "../models/user.model.js";
import { AppError } from "../utils/appError.js";
import type {
  AdminPayoutsQuery,
  CreateSellerPayoutInput,
  ReconcileSellerEarningsInput,
  SellerLedgerQuery,
  SellerPayoutsQuery,
  UpdateSellerPayoutInput,
} from "../validators/seller-finance.validators.js";

const isDuplicateKeyError = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  "code" in error &&
  (error as { code?: unknown }).code === 11000;

export const amountToPaisa = (amount: number): number => {
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new AppError(400, "Amount must be greater than zero.");
  }
  const scaled = amount * 100;
  const paisa = Math.round(scaled);
  if (paisa < 1 || !Number.isSafeInteger(paisa) || Math.abs(scaled - paisa) > 0.000001) {
    throw new AppError(400, "Amount must have at most two decimal places.");
  }
  return paisa;
};

const paisaToAmount = (paisa: number): number => paisa / 100;

const getPayoutEncryptionKey = (): Buffer =>
  createHmac("sha256", env.PAYOUT_ENCRYPTION_KEY ?? env.JWT_SECRET)
    .update("handmade-store:payout-account:v1")
    .digest();

const encryptPayoutAccount = (accountNumber: string): string => {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", getPayoutEncryptionKey(), iv);
  const encrypted = Buffer.concat([
    cipher.update(accountNumber, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return [
    "v1",
    iv.toString("base64url"),
    tag.toString("base64url"),
    encrypted.toString("base64url"),
  ].join(".");
};

const decryptPayoutAccount = (value: string): string => {
  // Legacy plaintext records remain readable for a safe rolling deployment.
  if (!value.startsWith("v1.")) return value;

  const [version, ivPart, tagPart, encryptedPart, extra] = value.split(".");
  if (
    version !== "v1" ||
    !ivPart ||
    !tagPart ||
    !encryptedPart ||
    extra !== undefined
  ) {
    throw new AppError(500, "Stored payout destination cannot be decrypted.");
  }

  try {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      getPayoutEncryptionKey(),
      Buffer.from(ivPart, "base64url")
    );
    decipher.setAuthTag(Buffer.from(tagPart, "base64url"));
    return Buffer.concat([
      decipher.update(Buffer.from(encryptedPart, "base64url")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    throw new AppError(
      500,
      "Payout destination decryption failed. Verify the configured payout encryption key."
    );
  }
};

const validateObjectId = (value: string, label: string): Types.ObjectId => {
  if (!Types.ObjectId.isValid(value)) {
    throw new AppError(400, `Invalid ${label}.`);
  }
  return new Types.ObjectId(value);
};

const initializeModels = async (): Promise<void> => {
  await Promise.all([
    SellerWallet.init(),
    SellerFinancialLedger.init(),
    SellerPayout.init(),
    Order.init(),
    User.init(),
  ]);
};

/**
 * Wallet rows are created before a financial transaction starts. The
 * unique sellerId index resolves concurrent first-use creation safely.
 */
export const ensureSellerWallet = async (
  sellerId: Types.ObjectId
): Promise<void> => {
  await Promise.all([SellerWallet.init(), User.init()]);
  try {
    await SellerWallet.updateOne(
      { sellerId },
      {
        $setOnInsert: {
          sellerId,
          availableBalancePaisa: 0,
          reservedBalancePaisa: 0,
          lifetimeEarningsPaisa: 0,
          refundedPaisa: 0,
          paidOutPaisa: 0,
        },
      },
      { upsert: true }
    );
  } catch (error) {
    if (!isDuplicateKeyError(error)) throw error;
  }

  const walletExists = await SellerWallet.exists({ sellerId });
  if (!walletExists) {
    throw new AppError(409, "Seller wallet could not be initialized.");
  }
};

/**
 * Called only inside the order-completion transaction. The event key and
 * wallet increment commit together, so retries cannot double-credit sales.
 */
export const creditCompletedOrderEarning = async (
  orderId: Types.ObjectId,
  sellerId: Types.ObjectId,
  total: number,
  paymentStatus: string,
  session: mongoose.ClientSession,
  actorId?: Types.ObjectId
): Promise<boolean> => {
  if (paymentStatus !== "paid") {
    throw new AppError(409, "Only a verified paid order can create seller earnings.");
  }
  const amountPaisa = amountToPaisa(total);
  const eventKey = `order:${orderId.toString()}:earning`;
  const existing = await SellerFinancialLedger.findOne({ eventKey }).session(session).lean();
  if (existing) return false;

  const walletUpdate = await SellerWallet.updateOne(
    { sellerId },
    {
      $inc: {
        availableBalancePaisa: amountPaisa,
        lifetimeEarningsPaisa: amountPaisa,
      },
    },
    { session }
  );
  if (walletUpdate.matchedCount !== 1) {
    throw new AppError(409, "Seller wallet is missing. Retry order completion.");
  }

  await SellerFinancialLedger.create(
    [{
      sellerId,
      orderId,
      type: "order_earning",
      amountPaisa,
      currency: "BDT",
      eventKey,
      note: "Gross proceeds from a completed and paid order. No platform commission is configured.",
      ...(actorId ? { actorId } : {}),
    }],
    { session }
  );
  return true;
};

/**
 * A confirmed gateway refund reverses a prior seller earning, if one exists.
 * A refund for an order that never earned seller proceeds does not create a
 * negative seller entry. Refunds after payout can make the wallet negative;
 * future earnings automatically offset that debt.
 */
export const debitConfirmedOrderRefund = async (
  orderId: Types.ObjectId,
  sellerId: Types.ObjectId,
  refundAmount: number,
  actorId: Types.ObjectId,
  session: mongoose.ClientSession
): Promise<boolean> => {
  const earningKey = `order:${orderId.toString()}:earning`;
  const earning = await SellerFinancialLedger.findOne({
    eventKey: earningKey,
    type: "order_earning",
  }).session(session).lean();
  if (!earning) return false;

  const eventKey = `order:${orderId.toString()}:refund`;
  const existing = await SellerFinancialLedger.findOne({ eventKey }).session(session).lean();
  if (existing) return false;

  const amountPaisa = amountToPaisa(refundAmount);
  const walletUpdate = await SellerWallet.updateOne(
    { sellerId },
    {
      $inc: {
        availableBalancePaisa: -amountPaisa,
        refundedPaisa: amountPaisa,
      },
    },
    { session }
  );
  if (walletUpdate.matchedCount !== 1) {
    throw new AppError(409, "Seller wallet is missing while recording the confirmed refund.");
  }

  await SellerFinancialLedger.create(
    [{
      sellerId,
      orderId,
      type: "refund_debit",
      amountPaisa: -amountPaisa,
      currency: "BDT",
      eventKey,
      note: "Seller earning reversed after the payment gateway confirmed a customer refund.",
      actorId,
    }],
    { session }
  );
  return true;
};

export interface SellerEarningsSummary {
  currency: "BDT";
  availableBalance: number;
  reservedBalance: number;
  lifetimeEarnings: number;
  refundedTotal: number;
  paidOutTotal: number;
}

export interface SellerLedgerItem {
  id: string;
  orderId: string | null;
  payoutId: string | null;
  actorId: string | null;
  type: string;
  amount: number;
  currency: "BDT";
  note: string;
  createdAt: Date;
}

export interface SellerPayoutItem {
  id: string;
  sellerId: string;
  amount: number;
  currency: "BDT";
  method: string;
  accountName: string;
  accountNumberMasked: string;
  accountNumber?: string;
  bankName: string | null;
  note: string | null;
  status: string;
  history: Array<{ action: string; actorId: string; note: string; reference: string | null; at: Date }>;
  reviewedBy: string | null;
  reviewedAt: Date | null;
  reviewNote: string | null;
  payoutReference: string | null;
  paidAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface SellerFinanceService {
  getEarnings(sellerId: string): Promise<SellerEarningsSummary>;
  listLedger(sellerId: string, query: SellerLedgerQuery): Promise<{
    entries: SellerLedgerItem[];
    pagination: { page: number; limit: number; total: number; totalPages: number };
  }>;
  listMyPayouts(sellerId: string, query: SellerPayoutsQuery): Promise<{
    payouts: SellerPayoutItem[];
    pagination: { page: number; limit: number; total: number; totalPages: number };
  }>;
  createPayout(sellerId: string, input: CreateSellerPayoutInput): Promise<{
    payout: SellerPayoutItem;
    idempotent: boolean;
  }>;
  listAdminPayouts(adminId: string, query: AdminPayoutsQuery): Promise<{
    payouts: SellerPayoutItem[];
    pagination: { page: number; limit: number; total: number; totalPages: number };
  }>;
  getAdminPayout(adminId: string, payoutId: string): Promise<SellerPayoutItem>;
  updateAdminPayout(adminId: string, payoutId: string, input: UpdateSellerPayoutInput): Promise<SellerPayoutItem>;
  reconcileCompletedEarnings(adminId: string, input: ReconcileSellerEarningsInput): Promise<{
    scanned: number;
    credited: number;
    alreadyRecorded: number;
    nextAfterOrderId: string | null;
    hasMore: boolean;
  }>;
}

const mapLedger = (entry: any): SellerLedgerItem => ({
  id: entry._id.toString(),
  orderId: entry.orderId?.toString() ?? null,
  payoutId: entry.payoutId?.toString() ?? null,
  actorId: entry.actorId?.toString() ?? null,
  type: entry.type,
  amount: paisaToAmount(entry.amountPaisa),
  currency: "BDT",
  note: entry.note,
  createdAt: entry.createdAt,
});

const mapPayout = (payout: any, revealAccountNumber = false): SellerPayoutItem => ({
  id: payout._id.toString(),
  sellerId: payout.sellerId.toString(),
  amount: paisaToAmount(payout.amountPaisa),
  currency: "BDT",
  method: payout.method,
  accountName: payout.accountName,
  accountNumberMasked: payout.accountNumberMasked,
  ...(revealAccountNumber && payout.accountNumber
    ? { accountNumber: decryptPayoutAccount(payout.accountNumber) }
    : {}),
  bankName: payout.bankName ?? null,
  note: payout.note ?? null,
  status: payout.status,
  history: (payout.history ?? []).map((event: any) => ({
    action: event.action,
    actorId: event.actorId.toString(),
    note: event.note,
    reference: event.reference ?? null,
    at: event.at,
  })),
  reviewedBy: payout.reviewedBy?.toString() ?? null,
  reviewedAt: payout.reviewedAt ?? null,
  reviewNote: payout.reviewNote ?? null,
  payoutReference: payout.payoutReference ?? null,
  paidAt: payout.paidAt ?? null,
  createdAt: payout.createdAt ?? payout._id.getTimestamp(),
  updatedAt: payout.updatedAt ?? payout.createdAt ?? payout._id.getTimestamp(),
});

const ensureActiveSeller = async (sellerId: Types.ObjectId): Promise<void> => {
  const seller = await User.findOne({
    _id: sellerId,
    role: "seller",
    isBlocked: false,
  }).select("_id").lean();
  if (!seller) throw new AppError(404, "Seller account not found.");
};

const ensureAdmin = async (adminId: Types.ObjectId): Promise<void> => {
  const admin = await User.findOne({
    _id: adminId,
    role: "admin",
    isBlocked: false,
  }).select("_id").lean();
  if (!admin) throw new AppError(403, "Admin access is required.");
};

export const createSellerFinanceService = (): SellerFinanceService => ({
  async getEarnings(sellerId) {
    const sellerObjectId = validateObjectId(sellerId, "seller ID");
    await ensureActiveSeller(sellerObjectId);
    await initializeModels();
    await ensureSellerWallet(sellerObjectId);
    const wallet = await SellerWallet.findOne({ sellerId: sellerObjectId }).lean();
    if (!wallet) throw new AppError(409, "Seller wallet is unavailable.");

    return {
      currency: "BDT",
      availableBalance: paisaToAmount(wallet.availableBalancePaisa),
      reservedBalance: paisaToAmount(wallet.reservedBalancePaisa),
      lifetimeEarnings: paisaToAmount(wallet.lifetimeEarningsPaisa),
      refundedTotal: paisaToAmount(wallet.refundedPaisa),
      paidOutTotal: paisaToAmount(wallet.paidOutPaisa),
    };
  },

  async listLedger(sellerId, query) {
    const sellerObjectId = validateObjectId(sellerId, "seller ID");
    await ensureActiveSeller(sellerObjectId);
    await initializeModels();
    const filter = {
      sellerId: sellerObjectId,
      ...(query.type ? { type: query.type } : {}),
    };
    const [entries, total] = await Promise.all([
      SellerFinancialLedger.find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .lean(),
      SellerFinancialLedger.countDocuments(filter),
    ]);
    return {
      entries: entries.map(mapLedger),
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  },

  async listMyPayouts(sellerId, query) {
    const sellerObjectId = validateObjectId(sellerId, "seller ID");
    await ensureActiveSeller(sellerObjectId);
    await initializeModels();
    const filter = {
      sellerId: sellerObjectId,
      ...(query.status ? { status: query.status } : {}),
    };
    const [payouts, total] = await Promise.all([
      SellerPayout.find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .lean(),
      SellerPayout.countDocuments(filter),
    ]);
    return {
      payouts: payouts.map((payout) => mapPayout(payout)),
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  },

  async createPayout(sellerId, input) {
    const sellerObjectId = validateObjectId(sellerId, "seller ID");
    await ensureActiveSeller(sellerObjectId);
    await initializeModels();
    await ensureSellerWallet(sellerObjectId);

    const amountPaisa = amountToPaisa(input.amount);
    const normalizedRequestKey = input.requestKey.toLowerCase();
    const existing = await SellerPayout.findOne({
      sellerId: sellerObjectId,
      requestKey: normalizedRequestKey,
    }).select("+accountNumber").lean();

    const normalizedAccountNumber = input.accountNumber.replace(/[ -]/g, "");
    const sameRequest = (payout: any) =>
      payout.amountPaisa === amountPaisa &&
      payout.method === input.method &&
      payout.accountName === input.accountName &&
      decryptPayoutAccount(payout.accountNumber) === normalizedAccountNumber &&
      (payout.bankName ?? undefined) === input.bankName &&
      (payout.note ?? undefined) === input.note;

    if (existing) {
      if (!sameRequest(existing)) {
        throw new AppError(409, "This payout request key was already used with different details.");
      }
      return { payout: mapPayout(existing), idempotent: true };
    }

    const payoutId = new Types.ObjectId();
    const session = await mongoose.startSession();
    let idempotentPayout: any = null;
    try {
      await session.withTransaction(async () => {
        // A concurrent retry may have committed after the initial lookup.
        // Re-check inside every transaction attempt before reserving funds.
        idempotentPayout = null;
        const existingInTransaction = await SellerPayout.findOne({
          sellerId: sellerObjectId,
          requestKey: normalizedRequestKey,
        }).select("+accountNumber").session(session).lean();

        if (existingInTransaction) {
          if (!sameRequest(existingInTransaction)) {
            throw new AppError(
              409,
              "This payout request key was already used with different details."
            );
          }
          idempotentPayout = existingInTransaction;
          return;
        }

        const walletUpdate = await SellerWallet.updateOne(
          {
            sellerId: sellerObjectId,
            availableBalancePaisa: { $gte: amountPaisa },
          },
          {
            $inc: {
              availableBalancePaisa: -amountPaisa,
              reservedBalancePaisa: amountPaisa,
            },
          },
          { session }
        );
        if (walletUpdate.matchedCount !== 1) {
          throw new AppError(409, "Insufficient available seller balance for this payout.");
        }

        const accountNumber = normalizedAccountNumber;
        const accountNumberMasked = `${"*".repeat(Math.max(0, accountNumber.length - 4))}${accountNumber.slice(-4)}`;
        await SellerPayout.create(
          [{
            _id: payoutId,
            sellerId: sellerObjectId,
            amountPaisa,
            currency: "BDT",
            requestKey: normalizedRequestKey,
            method: input.method,
            accountName: input.accountName,
            accountNumber: encryptPayoutAccount(accountNumber),
            accountNumberMasked,
            ...(input.bankName ? { bankName: input.bankName } : {}),
            ...(input.note ? { note: input.note } : {}),
            status: "requested",
            history: [{
              action: "requested",
              actorId: sellerObjectId,
              note: input.note ?? "Seller submitted a payout request.",
              at: new Date(),
            }],
          }],
          { session }
        );

        await SellerFinancialLedger.create(
          [{
            sellerId: sellerObjectId,
            payoutId,
            type: "payout_reserved",
            amountPaisa: -amountPaisa,
            currency: "BDT",
            eventKey: `payout:${payoutId.toString()}:reserved`,
            note: "Seller payout requested; funds moved from available to reserved balance.",
            actorId: sellerObjectId,
          }],
          { session }
        );
      });
      if (idempotentPayout) {
        return { payout: mapPayout(idempotentPayout), idempotent: true };
      }
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;
      const duplicate = await SellerPayout.findOne({
        sellerId: sellerObjectId,
        requestKey: normalizedRequestKey,
      }).select("+accountNumber").lean();
      if (!duplicate || !sameRequest(duplicate)) {
        throw new AppError(409, "Payout request key conflict. Use a new request key for a different payout.");
      }
      return { payout: mapPayout(duplicate), idempotent: true };
    } finally {
      await session.endSession();
    }

    const payout = await SellerPayout.findById(payoutId).lean();
    if (!payout) throw new AppError(500, "Payout request could not be loaded.");
    return { payout: mapPayout(payout), idempotent: false };
  },

  async listAdminPayouts(adminId, query) {
    const adminObjectId = validateObjectId(adminId, "admin ID");
    await ensureAdmin(adminObjectId);
    await initializeModels();
    const filter = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.sellerId ? { sellerId: new Types.ObjectId(query.sellerId) } : {}),
    };
    const [payouts, total] = await Promise.all([
      SellerPayout.find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .lean(),
      SellerPayout.countDocuments(filter),
    ]);
    return {
      payouts: payouts.map((payout) => mapPayout(payout)),
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  },

  async getAdminPayout(adminId, payoutId) {
    const adminObjectId = validateObjectId(adminId, "admin ID");
    await ensureAdmin(adminObjectId);
    const payoutObjectId = validateObjectId(payoutId, "payout ID");
    await initializeModels();
    const payout = await SellerPayout.findById(payoutObjectId)
      .select("+accountNumber")
      .lean();
    if (!payout) throw new AppError(404, "Payout request not found.");
    return mapPayout(payout, true);
  },

  async updateAdminPayout(adminId, payoutId, input) {
    const adminObjectId = validateObjectId(adminId, "admin ID");
    const payoutObjectId = validateObjectId(payoutId, "payout ID");
    await ensureAdmin(adminObjectId);
    await initializeModels();

    const payoutSnapshot = await SellerPayout.findById(payoutObjectId).select("sellerId").lean();
    if (!payoutSnapshot) throw new AppError(404, "Payout request not found.");
    await ensureSellerWallet(payoutSnapshot.sellerId);

    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        const payout = await SellerPayout.findById(payoutObjectId).session(session);
        if (!payout) throw new AppError(404, "Payout request not found.");

        const now = new Date();
        const historyAction =
          input.action === "approve"
            ? "approved"
            : input.action === "reject"
              ? "rejected"
              : "paid";
        const setFields: Record<string, unknown> = {
          reviewedBy: adminObjectId,
          reviewedAt: now,
          reviewNote: input.note,
        };

        if (input.action === "approve") {
          if (payout.status !== "requested") {
            throw new AppError(409, "Only requested payouts can be approved.");
          }
          setFields.status = "approved";
        } else if (input.action === "reject") {
          if (payout.status !== "requested" && payout.status !== "approved") {
            throw new AppError(409, "Only requested or approved payouts can be rejected.");
          }
          const walletUpdate = await SellerWallet.updateOne(
            {
              sellerId: payout.sellerId,
              reservedBalancePaisa: { $gte: payout.amountPaisa },
            },
            {
              $inc: {
                availableBalancePaisa: payout.amountPaisa,
                reservedBalancePaisa: -payout.amountPaisa,
              },
            },
            { session }
          );
          if (walletUpdate.matchedCount !== 1) {
            throw new AppError(409, "Reserved seller balance is inconsistent; payout rejection was not applied.");
          }
          await SellerFinancialLedger.create(
            [{
              sellerId: payout.sellerId,
              payoutId: payout._id,
              type: "payout_released",
              amountPaisa: payout.amountPaisa,
              currency: "BDT",
              eventKey: `payout:${payout._id.toString()}:released`,
              note: "Reserved payout funds released after admin rejection.",
              actorId: adminObjectId,
            }],
            { session }
          );
          setFields.status = "rejected";
        } else {
          if (payout.status !== "approved") {
            throw new AppError(409, "Only approved payouts can be marked as paid.");
          }
          const walletUpdate = await SellerWallet.updateOne(
            {
              sellerId: payout.sellerId,
              availableBalancePaisa: { $gte: 0 },
              reservedBalancePaisa: { $gte: payout.amountPaisa },
            },
            {
              $inc: {
                reservedBalancePaisa: -payout.amountPaisa,
                paidOutPaisa: payout.amountPaisa,
              },
            },
            { session }
          );
          if (walletUpdate.matchedCount !== 1) {
            throw new AppError(
              409,
              "Payout cannot be settled while the seller has an outstanding refund debit or inconsistent reserved funds."
            );
          }
          await SellerFinancialLedger.create(
            [{
              sellerId: payout.sellerId,
              payoutId: payout._id,
              type: "payout_paid",
              amountPaisa: -payout.amountPaisa,
              currency: "BDT",
              eventKey: `payout:${payout._id.toString()}:paid`,
              note: "Reserved funds finalized as paid after admin recorded the transfer reference.",
              actorId: adminObjectId,
            }],
            { session }
          );
          setFields.status = "paid";
          setFields.payoutReference = input.payoutReference;
          setFields.paidAt = now;
        }

        const updated = await SellerPayout.findOneAndUpdate(
          { _id: payoutObjectId, status: payout.status },
          {
            $set: setFields,
            $push: {
              history: {
                action: historyAction,
                actorId: adminObjectId,
                note: input.note,
                ...(input.payoutReference ? { reference: input.payoutReference } : {}),
                at: now,
              },
            },
          },
          { returnDocument: "after", runValidators: true, session }
        );
        if (!updated) {
          throw new AppError(409, "Payout changed during admin review. Refresh and try again.");
        }
      });
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        throw new AppError(409, "This transfer reference or payout ledger event has already been recorded.");
      }
      throw error;
    } finally {
      await session.endSession();
    }
    const refreshed = await SellerPayout.findById(payoutObjectId).lean();
    if (!refreshed) throw new AppError(404, "Payout request not found.");
    return mapPayout(refreshed);
  },

  async reconcileCompletedEarnings(adminId, input) {
    const adminObjectId = validateObjectId(adminId, "admin ID");
    await ensureAdmin(adminObjectId);
    await initializeModels();

    const filter: QueryFilter<OrderRecord> = {
      status: "completed",
      "payment.status": "paid",
      ...(input.afterOrderId
        ? { _id: { $gt: new Types.ObjectId(input.afterOrderId) } }
        : {}),
    };
    const orders = await Order.find(filter)
      .select("_id sellerId total payment.status")
      .sort({ _id: 1 })
      .limit(input.limit)
      .lean();

    let credited = 0;
    let alreadyRecorded = 0;
    for (const order of orders) {
      await ensureSellerWallet(order.sellerId);
      const session = await mongoose.startSession();
      let didCredit = false;
      try {
        await session.withTransaction(async () => {
          // Reset on every callback attempt because the driver may retry
          // a transaction after a transient write conflict.
          didCredit = await creditCompletedOrderEarning(
            order._id,
            order.sellerId,
            order.total,
            order.payment.status,
            session,
            adminObjectId
          );
        });
        if (didCredit) credited += 1;
        else alreadyRecorded += 1;
      } finally {
        await session.endSession();
      }
    }

    return {
      scanned: orders.length,
      credited,
      alreadyRecorded,
      nextAfterOrderId: orders.at(-1)?._id.toString() ?? null,
      hasMore: orders.length === input.limit,
    };
  },
});

export const sellerFinanceService = createSellerFinanceService();
