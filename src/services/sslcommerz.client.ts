import { z } from "zod";

import { env } from "../config/env.js";
import { AppError } from "../utils/appError.js";

// --------------------------------------------------
// PAYMENT TYPES
// --------------------------------------------------

export interface GatewaySession {
  gatewayPageUrl: string;
  sessionKey: string;
}

export interface GatewayValidation {
  status: string;
  transactionId: string;
  validationId: string;
  bankTransactionId: string;
  amount: number;
  currency: string;
  currencyType: string;
  riskLevel: 0 | 1;
  riskTitle: string;
}

// --------------------------------------------------
// REFUND TYPES
// --------------------------------------------------

export interface GatewayRefundInput {
  bankTransactionId: string;
  refundTransactionId: string;
  amount: number;
  remarks: string;
  merchantReference?: string;
}

export interface GatewayRefundInitiation {
  bankTransactionId: string;
  refundTransactionId: string;
  refundReferenceId: string | null;
  status: "success" | "failed" | "processing";
  errorReason: string | null;
}

export interface GatewayRefundQueryInput {
  refundReferenceId: string;
  bankTransactionId?: string;
}

export interface GatewayRefundQuery {
  refundReferenceId: string;
  bankTransactionId: string | null;
  status: "refunded" | "processing" | "cancelled";
  initiatedAt: string | null;
  refundedAt: string | null;
  errorReason: string | null;
}

// --------------------------------------------------
// CONFIGURATION
// --------------------------------------------------

export interface SslCommerzClientConfig {
  isSandbox: boolean;
  storeId?: string;
  storePassword?: string;
}

const defaultConfig: SslCommerzClientConfig = {
  isSandbox: env.SSLC_IS_SANDBOX,
  storeId: env.SSLC_STORE_ID,
  storePassword: env.SSLC_STORE_PASSWORD,
};

// --------------------------------------------------
// RESPONSE SCHEMAS
// --------------------------------------------------

const initiationResponseSchema = z
  .object({
    status: z.string(),
    GatewayPageURL: z.string().url().optional(),
    sessionkey: z.string().min(1).max(100).optional(),
  })
  .passthrough();

const validationResponseSchema = z
  .object({
    status: z.string(),
    tran_id: z.string().min(1).max(30),
    val_id: z.string().min(1).max(50),

    // Required for actual refund processing.
    bank_tran_id: z.string().min(1).max(80),

    amount: z.union([z.string(), z.number()]),
    currency: z.string().length(3),
    currency_type: z.string().length(3),
    risk_level: z.union([z.string(), z.number()]),
    risk_title: z.string().max(50).optional(),
  })
  .passthrough();

const refundInitiationResponseSchema = z
  .object({
    APIConnect: z.string(),
    bank_tran_id: z.string().max(80).optional(),
    trans_id: z.string().max(30).optional(),
    refund_ref_id: z.string().min(1).max(50).optional(),
    status: z.string(),
    errorReason: z.string().max(255).optional(),
  })
  .passthrough();

const refundQueryResponseSchema = z
  .object({
    APIConnect: z.string(),
    bank_tran_id: z.string().max(80).optional(),
    tran_id: z.string().max(30).optional(),
    refund_ref_id: z.string().min(1).max(50),
    initiated_on: z.string().optional(),
    refunded_on: z.string().optional(),
    status: z.string(),
    errorReason: z.string().max(255).optional(),
  })
  .passthrough();

type FetchImplementation = typeof fetch;

// --------------------------------------------------
// GATEWAY HELPERS
// --------------------------------------------------

const getGatewayHost = (
  configuration: SslCommerzClientConfig
): string =>
  configuration.isSandbox
    ? "https://sandbox.sslcommerz.com"
    : "https://securepay.sslcommerz.com";

const requireCredentials = (
  configuration: SslCommerzClientConfig = defaultConfig
) => {
  if (
    !configuration.storeId ||
    !configuration.storePassword
  ) {
    throw new AppError(
      503,
      "SSLCommerz payment configuration is unavailable."
    );
  }

  return {
    storeId: configuration.storeId,
    storePassword: configuration.storePassword,
  };
};

const parseAmount = (
  value: string | number
): number => {
  const amount = Number(value);
  const paisa = Math.round(amount * 100);

  if (
    !Number.isFinite(amount) ||
    amount <= 0 ||
    !Number.isSafeInteger(paisa) ||
    Math.abs(amount * 100 - paisa) > 0.000001
  ) {
    throw new AppError(
      502,
      "SSLCommerz returned an invalid transaction amount."
    );
  }

  return paisa / 100;
};

const validateBankTransactionId = (
  value: string
): string => {
  const result = value.trim();

  if (!result || result.length > 80) {
    throw new AppError(
      400,
      "Invalid bank transaction ID."
    );
  }

  return result;
};

const validateRefundTransactionId = (
  value: string
): string => {
  const result = value.trim();

  if (
    !result ||
    result.length > 30 ||
    !/^[A-Za-z0-9_-]+$/.test(result)
  ) {
    throw new AppError(
      400,
      "Invalid refund transaction ID."
    );
  }

  return result;
};

const validateRefundReferenceId = (
  value: string
): string => {
  const result = value.trim();

  if (!result || result.length > 50) {
    throw new AppError(
      400,
      "Invalid refund reference ID."
    );
  }

  return result;
};

const requireSuccessfulApiConnection = (
  value: string
): void => {
  if (value.trim().toUpperCase() !== "DONE") {
    throw new AppError(
      502,
      "SSLCommerz could not authenticate the refund API request."
    );
  }
};

const requestGatewayJson = async (
  fetcher: FetchImplementation,
  url: URL,
  errorMessage: string
): Promise<unknown> => {
  let response: Response;

  try {
    response = await fetcher(url, {
      method: "GET",
      headers: {
        Accept: "application/json",
      },
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw new AppError(
      502,
      errorMessage
    );
  }

  if (!response.ok) {
    throw new AppError(
      502,
      errorMessage
    );
  }

  try {
    return await response.json();
  } catch {
    throw new AppError(
      502,
      "Invalid response from SSLCommerz."
    );
  }
};

// --------------------------------------------------
// CLIENT
// --------------------------------------------------

export const createSslCommerzClient = (
  fetcher: FetchImplementation = fetch,
  configuration: SslCommerzClientConfig = defaultConfig
) => ({
  // ----------------------------------------------
  // CREATE PAYMENT SESSION
  // ----------------------------------------------

  async initiateSession(
    parameters: URLSearchParams
  ): Promise<GatewaySession> {
    let response: Response;

    try {
      response = await fetcher(
        `${getGatewayHost(configuration)}/gwprocess/v4/api.php`,
        {
          method: "POST",
          headers: {
            "Content-Type":
              "application/x-www-form-urlencoded",
            Accept: "application/json",
          },
          body: parameters,
          redirect: "error",
          signal: AbortSignal.timeout(15000),
        }
      );
    } catch {
      throw new AppError(
        502,
        "Unable to connect to SSLCommerz."
      );
    }

    if (!response.ok) {
      throw new AppError(
        502,
        "SSLCommerz session request failed."
      );
    }

    let rawResponse: unknown;

    try {
      rawResponse = await response.json();
    } catch {
      throw new AppError(
        502,
        "Invalid response from SSLCommerz."
      );
    }

    const parsed =
      initiationResponseSchema.safeParse(rawResponse);

    if (
      !parsed.success ||
      parsed.data.status !== "SUCCESS" ||
      !parsed.data.GatewayPageURL ||
      !parsed.data.sessionkey
    ) {
      throw new AppError(
        502,
        "SSLCommerz could not create a payment session."
      );
    }

    let gatewayUrl: URL;

    try {
      gatewayUrl = new URL(
        parsed.data.GatewayPageURL
      );
    } catch {
      throw new AppError(
        502,
        "SSLCommerz returned an invalid payment URL."
      );
    }

    const expectedHost =
      new URL(getGatewayHost(configuration)).hostname;

    if (
      gatewayUrl.protocol !== "https:" ||
      gatewayUrl.hostname !== expectedHost ||
      gatewayUrl.port !== "" ||
      gatewayUrl.username !== "" ||
      gatewayUrl.password !== "" ||
      !gatewayUrl.pathname.startsWith("/gwprocess/v4/")
    ) {
      throw new AppError(
        502,
        "SSLCommerz returned an untrusted payment URL."
      );
    }

    return {
      gatewayPageUrl: gatewayUrl.toString(),
      sessionKey: parsed.data.sessionkey,
    };
  },

  // ----------------------------------------------
  // VALIDATE PAYMENT TRANSACTION
  // ----------------------------------------------

  async validateTransaction(
    validationId: string
  ): Promise<GatewayValidation> {
    if (
      !validationId ||
      validationId.trim().length === 0 ||
      validationId.length > 50
    ) {
      throw new AppError(
        400,
        "Invalid payment validation ID."
      );
    }

    const credentials =
      requireCredentials(configuration);

    const url = new URL(
      "/validator/api/validationserverAPI.php",
      getGatewayHost(configuration)
    );

    url.searchParams.set(
      "val_id",
      validationId.trim()
    );

    url.searchParams.set(
      "store_id",
      credentials.storeId
    );

    url.searchParams.set(
      "store_passwd",
      credentials.storePassword
    );

    url.searchParams.set(
      "format",
      "json"
    );

    let response: Response;

    try {
      response = await fetcher(url, {
        method: "GET",
        headers: {
          Accept: "application/json",
        },
        redirect: "error",
        signal: AbortSignal.timeout(15000),
      });
    } catch {
      throw new AppError(
        502,
        "Unable to validate payment with SSLCommerz."
      );
    }

    if (!response.ok) {
      throw new AppError(
        502,
        "SSLCommerz payment validation failed."
      );
    }

    let rawResponse: unknown;

    try {
      rawResponse = await response.json();
    } catch {
      throw new AppError(
        502,
        "Invalid payment validation response."
      );
    }

    const parsed =
      validationResponseSchema.safeParse(rawResponse);

    if (!parsed.success) {
      throw new AppError(
        502,
        "Incomplete SSLCommerz validation response."
      );
    }

    const data = parsed.data;
    const riskLevel = Number(data.risk_level);

    if (
      riskLevel !== 0 &&
      riskLevel !== 1
    ) {
      throw new AppError(
        502,
        "SSLCommerz returned an unsupported risk level."
      );
    }

    return {
      status: data.status.trim().toUpperCase(),

      transactionId: data.tran_id,

      validationId: data.val_id,

      bankTransactionId:
        validateBankTransactionId(
          data.bank_tran_id
        ),

      amount: parseAmount(data.amount),

      currency:
        data.currency.trim().toUpperCase(),

      currencyType:
        data.currency_type.trim().toUpperCase(),

      riskLevel,

      riskTitle:
        data.risk_title?.slice(0, 50) ??
        (riskLevel === 1 ? "Risky" : "Safe"),
    };
  },

  // ----------------------------------------------
  // INITIATE REAL REFUND
  // ----------------------------------------------

  async initiateRefund(
    input: GatewayRefundInput
  ): Promise<GatewayRefundInitiation> {
    const bankTransactionId =
      validateBankTransactionId(
        input.bankTransactionId
      );

    const refundTransactionId =
      validateRefundTransactionId(
        input.refundTransactionId
      );

    const amount = parseAmount(input.amount);

    const remarks = input.remarks.trim();

    if (!remarks || remarks.length > 255) {
      throw new AppError(
        400,
        "Refund remarks must contain between 1 and 255 characters."
      );
    }

    if (
      input.merchantReference !== undefined &&
      (
        !input.merchantReference.trim() ||
        input.merchantReference.trim().length > 50
      )
    ) {
      throw new AppError(
        400,
        "Invalid merchant refund reference."
      );
    }

    const credentials =
      requireCredentials(configuration);

    const url = new URL(
      "/validator/api/merchantTransIDvalidationAPI.php",
      getGatewayHost(configuration)
    );

    url.searchParams.set(
      "bank_tran_id",
      bankTransactionId
    );

    url.searchParams.set(
      "refund_trans_id",
      refundTransactionId
    );

    url.searchParams.set(
      "refund_amount",
      amount.toFixed(2)
    );

    url.searchParams.set(
      "refund_remarks",
      remarks
    );

    if (input.merchantReference) {
      url.searchParams.set(
        "refe_id",
        input.merchantReference.trim()
      );
    }

    url.searchParams.set(
      "store_id",
      credentials.storeId
    );

    url.searchParams.set(
      "store_passwd",
      credentials.storePassword
    );

    url.searchParams.set("v", "1");
    url.searchParams.set("format", "json");

    const rawResponse = await requestGatewayJson(
      fetcher,
      url,
      "Unable to connect to SSLCommerz refund service."
    );

    const parsed =
      refundInitiationResponseSchema.safeParse(
        rawResponse
      );

    if (!parsed.success) {
      throw new AppError(
        502,
        "Incomplete SSLCommerz refund initiation response."
      );
    }

    const data = parsed.data;

    requireSuccessfulApiConnection(
      data.APIConnect
    );

    if (
      data.bank_tran_id &&
      data.bank_tran_id !== bankTransactionId
    ) {
      throw new AppError(
        502,
        "SSLCommerz refund transaction does not match the original payment."
      );
    }

    const status =
      data.status.trim().toLowerCase();

    if (
      status !== "success" &&
      status !== "failed" &&
      status !== "processing"
    ) {
      throw new AppError(
        502,
        "SSLCommerz returned an unsupported refund initiation status."
      );
    }

    const refundReferenceId =
      data.refund_ref_id
        ? validateRefundReferenceId(
            data.refund_ref_id
          )
        : null;

    if (
      (
        status === "success" ||
        status === "processing"
      ) &&
      !refundReferenceId
    ) {
      throw new AppError(
        502,
        "SSLCommerz did not return a refund reference. Reconciliation is required before retrying."
      );
    }

    return {
      bankTransactionId,

      refundTransactionId,

      refundReferenceId,

      status,

      errorReason:
        data.errorReason?.slice(0, 255) || null,
    };
  },

  // ----------------------------------------------
  // QUERY REFUND STATUS
  // ----------------------------------------------

  async queryRefund(
    input: GatewayRefundQueryInput
  ): Promise<GatewayRefundQuery> {
    const refundReferenceId =
      validateRefundReferenceId(
        input.refundReferenceId
      );

    const expectedBankTransactionId =
      input.bankTransactionId
        ? validateBankTransactionId(
            input.bankTransactionId
          )
        : undefined;

    const credentials =
      requireCredentials(configuration);

    const url = new URL(
      "/validator/api/merchantTransIDvalidationAPI.php",
      getGatewayHost(configuration)
    );

    url.searchParams.set(
      "refund_ref_id",
      refundReferenceId
    );

    url.searchParams.set(
      "store_id",
      credentials.storeId
    );

    url.searchParams.set(
      "store_passwd",
      credentials.storePassword
    );

    url.searchParams.set(
      "format",
      "json"
    );

    const rawResponse = await requestGatewayJson(
      fetcher,
      url,
      "Unable to connect to SSLCommerz refund status service."
    );

    const parsed =
      refundQueryResponseSchema.safeParse(
        rawResponse
      );

    if (!parsed.success) {
      throw new AppError(
        502,
        "Incomplete SSLCommerz refund status response."
      );
    }

    const data = parsed.data;

    requireSuccessfulApiConnection(
      data.APIConnect
    );

    if (
      data.refund_ref_id !== refundReferenceId
    ) {
      throw new AppError(
        502,
        "SSLCommerz returned a different refund reference."
      );
    }

    const bankTransactionId =
      data.bank_tran_id?.trim() || null;

    if (
      expectedBankTransactionId &&
      bankTransactionId &&
      bankTransactionId !==
        expectedBankTransactionId
    ) {
      throw new AppError(
        502,
        "SSLCommerz refund status belongs to a different bank transaction."
      );
    }

    const status =
      data.status.trim().toLowerCase();

    if (
      status !== "refunded" &&
      status !== "processing" &&
      status !== "cancelled"
    ) {
      throw new AppError(
        502,
        "SSLCommerz returned an unsupported refund status."
      );
    }

    return {
      refundReferenceId,

      bankTransactionId,

      status,

      initiatedAt:
        data.initiated_on ?? null,

      refundedAt:
        data.refunded_on ?? null,

      errorReason:
        data.errorReason?.slice(0, 255) || null,
    };
  },
});

// --------------------------------------------------
// DEFAULT CLIENT
// --------------------------------------------------

export const sslCommerzClient =
  createSslCommerzClient();

export const getSslCommerzCredentials =
  requireCredentials;