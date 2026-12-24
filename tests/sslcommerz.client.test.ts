import { test } from "node:test";
import assert from "node:assert/strict";

import {
  createSslCommerzClient,
} from "../src/services/sslcommerz.client.js";

import type {
  SslCommerzClientConfig,
} from "../src/services/sslcommerz.client.js";

// --------------------------------------------------
// CONFIGURATION
// --------------------------------------------------

const sandboxConfig: SslCommerzClientConfig = {
  isSandbox: true,
  storeId: "testbox",
  storePassword: "not-a-real-store-password",
};

// --------------------------------------------------
// HELPERS
// --------------------------------------------------

const jsonResponse = (
  payload: unknown,
  status = 200
): Response =>
  new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json",
    },
  });

const validValidationPayload = {
  status: "VALIDATED",
  tran_id: "HMS123456789012345678901234",
  val_id: "validation-123456",
  bank_tran_id: "BANK123456789",
  amount: "100.00",
  currency: "BDT",
  currency_type: "BDT",
  risk_level: "0",
  risk_title: "Safe",
};

// --------------------------------------------------
// SESSION TESTS
// --------------------------------------------------

test(
  "accepts a trusted HTTPS SSLCommerz gateway URL",
  async () => {
    const requestedUrls: string[] = [];
    const requestInits: Array<
      RequestInit | undefined
    > = [];

    const client = createSslCommerzClient(
      async (input, init) => {
        requestedUrls.push(String(input));
        requestInits.push(init);

        return jsonResponse({
          status: "SUCCESS",
          GatewayPageURL:
            "https://sandbox.sslcommerz.com/gwprocess/v4/gw.php?session=abc123",
          sessionkey: "session-key-123",
        });
      },
      sandboxConfig
    );

    const parameters = new URLSearchParams({
      store_id: sandboxConfig.storeId!,
      total_amount: "100.00",
      currency: "BDT",
      tran_id: "HMS123456789012345678901234",
    });

    const result =
      await client.initiateSession(parameters);

    const requestedUrl = requestedUrls[0];
    const requestInit = requestInits[0];

    assert.ok(requestedUrl);
    assert.ok(requestInit);

    assert.equal(
      requestedUrl,
      "https://sandbox.sslcommerz.com/gwprocess/v4/api.php"
    );

    assert.equal(requestInit.method, "POST");
    assert.equal(requestInit.redirect, "error");

    assert.equal(
      String(requestInit.body),
      parameters.toString()
    );

    assert.equal(
      result.gatewayPageUrl,
      "https://sandbox.sslcommerz.com/gwprocess/v4/gw.php?session=abc123"
    );

    assert.equal(
      result.sessionKey,
      "session-key-123"
    );
  }
);

test(
  "rejects a lookalike gateway hostname",
  async () => {
    const client = createSslCommerzClient(
      async () =>
        jsonResponse({
          status: "SUCCESS",
          GatewayPageURL:
            "https://sandbox.sslcommerz.com.attacker.test/gwprocess/v4/gw.php",
          sessionkey: "session-key-123",
        }),
      sandboxConfig
    );

    await assert.rejects(() =>
      client.initiateSession(
        new URLSearchParams()
      )
    );
  }
);

test(
  "rejects unexpected ports and URL credentials",
  async () => {
    const urls = [
      "https://sandbox.sslcommerz.com:8443/gwprocess/v4/gw.php",
      "https://fake@sandbox.sslcommerz.com/gwprocess/v4/gw.php",
    ];

    for (const gatewayPageUrl of urls) {
      const client = createSslCommerzClient(
        async () =>
          jsonResponse({
            status: "SUCCESS",
            GatewayPageURL: gatewayPageUrl,
            sessionkey: "session-key-123",
          }),
        sandboxConfig
      );

      await assert.rejects(() =>
        client.initiateSession(
          new URLSearchParams()
        )
      );
    }
  }
);

test(
  "rejects failed and malformed session responses",
  async () => {
    const failedClient = createSslCommerzClient(
      async () =>
        jsonResponse({
          status: "FAILED",
          failedreason: "Invalid store",
        }),
      sandboxConfig
    );

    await assert.rejects(() =>
      failedClient.initiateSession(
        new URLSearchParams()
      )
    );

    const malformedClient = createSslCommerzClient(
      async () =>
        new Response("not-json", {
          status: 200,
          headers: {
            "Content-Type": "application/json",
          },
        }),
      sandboxConfig
    );

    await assert.rejects(() =>
      malformedClient.initiateSession(
        new URLSearchParams()
      )
    );
  }
);

test(
  "handles network and HTTP session errors",
  async () => {
    const networkClient = createSslCommerzClient(
      async () => {
        throw new Error("Internal network detail");
      },
      sandboxConfig
    );

    await assert.rejects(
      () =>
        networkClient.initiateSession(
          new URLSearchParams()
        ),
      (error: unknown) => {
        assert.equal(
          (error as { statusCode?: number }).statusCode,
          502
        );

        assert.equal(
          (error as Error).message,
          "Unable to connect to SSLCommerz."
        );

        return true;
      }
    );

    const httpClient = createSslCommerzClient(
      async () => jsonResponse({}, 503),
      sandboxConfig
    );

    await assert.rejects(() =>
      httpClient.initiateSession(
        new URLSearchParams()
      )
    );
  }
);

// --------------------------------------------------
// PAYMENT VALIDATION TESTS
// --------------------------------------------------

test(
  "validates transaction identity, bank ID, amount, currency and credentials",
  async () => {
    const requestedUrls: string[] = [];
    const requestInits: Array<
      RequestInit | undefined
    > = [];

    const client = createSslCommerzClient(
      async (input, init) => {
        requestedUrls.push(String(input));
        requestInits.push(init);

        return jsonResponse(
          validValidationPayload
        );
      },
      sandboxConfig
    );

    const result =
      await client.validateTransaction(
        "validation-123456"
      );

    const requestedUrl = requestedUrls[0];
    const requestInit = requestInits[0];

    assert.ok(requestedUrl);
    assert.ok(requestInit);

    const parsedUrl =
      new URL(requestedUrl);

    assert.equal(
      parsedUrl.origin,
      "https://sandbox.sslcommerz.com"
    );

    assert.equal(
      parsedUrl.pathname,
      "/validator/api/validationserverAPI.php"
    );

    assert.equal(
      parsedUrl.searchParams.get("val_id"),
      "validation-123456"
    );

    assert.equal(
      parsedUrl.searchParams.get("store_id"),
      sandboxConfig.storeId
    );

    assert.equal(
      parsedUrl.searchParams.get("store_passwd"),
      sandboxConfig.storePassword
    );

    assert.equal(
      parsedUrl.searchParams.get("format"),
      "json"
    );

    assert.equal(requestInit.method, "GET");
    assert.equal(requestInit.redirect, "error");

    assert.deepEqual(result, {
      status: "VALIDATED",
      transactionId:
        "HMS123456789012345678901234",
      validationId: "validation-123456",
      bankTransactionId: "BANK123456789",
      amount: 100,
      currency: "BDT",
      currencyType: "BDT",
      riskLevel: 0,
      riskTitle: "Safe",
    });
  }
);

test(
  "rejects a validation response without bank transaction ID",
  async () => {
    const payload = {
      ...validValidationPayload,
    };

    delete (
      payload as Partial<
        typeof validValidationPayload
      >
    ).bank_tran_id;

    const client = createSslCommerzClient(
      async () => jsonResponse(payload),
      sandboxConfig
    );

    await assert.rejects(() =>
      client.validateTransaction(
        "validation-123456"
      )
    );
  }
);

test(
  "preserves high-risk status for manual review",
  async () => {
    const client = createSslCommerzClient(
      async () =>
        jsonResponse({
          ...validValidationPayload,
          risk_level: "1",
          risk_title: "High Risk Transaction",
        }),
      sandboxConfig
    );

    const result =
      await client.validateTransaction(
        "validation-123456"
      );

    assert.equal(result.riskLevel, 1);

    assert.equal(
      result.riskTitle,
      "High Risk Transaction"
    );
  }
);

test(
  "rejects missing risk and currency type fields",
  async () => {
    const missingRiskLevel = {
      status: "VALIDATED",
      tran_id: "HMS123456789012345678901234",
      val_id: "validation-123456",
      bank_tran_id: "BANK123456789",
      amount: "100.00",
      currency: "BDT",
      currency_type: "BDT",
    };

    const missingCurrencyType = {
      status: "VALIDATED",
      tran_id: "HMS123456789012345678901234",
      val_id: "validation-123456",
      bank_tran_id: "BANK123456789",
      amount: "100.00",
      currency: "BDT",
      risk_level: "0",
    };

    for (const payload of [
      missingRiskLevel,
      missingCurrencyType,
    ]) {
      const client = createSslCommerzClient(
        async () => jsonResponse(payload),
        sandboxConfig
      );

      await assert.rejects(() =>
        client.validateTransaction(
          "validation-123456"
        )
      );
    }
  }
);

test(
  "rejects unsupported risk levels and fractional paisa",
  async () => {
    const unsupportedRiskClient =
      createSslCommerzClient(
        async () =>
          jsonResponse({
            ...validValidationPayload,
            risk_level: "2",
          }),
        sandboxConfig
      );

    await assert.rejects(() =>
      unsupportedRiskClient.validateTransaction(
        "validation-123456"
      )
    );

    const invalidAmountClient =
      createSslCommerzClient(
        async () =>
          jsonResponse({
            ...validValidationPayload,
            amount: "100.001",
          }),
        sandboxConfig
      );

    await assert.rejects(() =>
      invalidAmountClient.validateTransaction(
        "validation-123456"
      )
    );
  }
);

test(
  "rejects missing credentials and invalid validation IDs",
  async () => {
    const noCredentialsClient =
      createSslCommerzClient(
        async () =>
          jsonResponse(validValidationPayload),
        {
          isSandbox: true,
        }
      );

    await assert.rejects(() =>
      noCredentialsClient.validateTransaction(
        "validation-123456"
      )
    );

    const client = createSslCommerzClient(
      async () =>
        jsonResponse(validValidationPayload),
      sandboxConfig
    );

    await assert.rejects(() =>
      client.validateTransaction("")
    );

    await assert.rejects(() =>
      client.validateTransaction("v".repeat(51))
    );
  }
);

// --------------------------------------------------
// REFUND INITIATION TESTS
// --------------------------------------------------

test(
  "initiates a refund with the required SSLCommerz parameters",
  async () => {
    let requestedUrl = "";

    const client = createSslCommerzClient(
      async (input) => {
        requestedUrl = String(input);

        return jsonResponse({
          APIConnect: "DONE",
          bank_tran_id: "BANK123456789",
          trans_id: "HMS123456789012345678901234",
          refund_ref_id: "REFUND-REFERENCE-123",
          status: "success",
          errorReason: "",
        });
      },
      sandboxConfig
    );

    const result =
      await client.initiateRefund({
        bankTransactionId: "BANK123456789",
        refundTransactionId:
          "HMR123456789012345678901234",
        amount: 100,
        remarks: "Customer refund",
        merchantReference: "ORDER123",
      });

    const url = new URL(requestedUrl);

    assert.equal(
      url.pathname,
      "/validator/api/merchantTransIDvalidationAPI.php"
    );

    assert.equal(
      url.searchParams.get("bank_tran_id"),
      "BANK123456789"
    );

    assert.equal(
      url.searchParams.get("refund_trans_id"),
      "HMR123456789012345678901234"
    );

    assert.equal(
      url.searchParams.get("refund_amount"),
      "100.00"
    );

    assert.equal(
      url.searchParams.get("refund_remarks"),
      "Customer refund"
    );

    assert.equal(
      url.searchParams.get("refe_id"),
      "ORDER123"
    );

    assert.equal(
      url.searchParams.get("store_id"),
      "testbox"
    );

    assert.equal(
      url.searchParams.get("store_passwd"),
      "not-a-real-store-password"
    );

    assert.equal(
      url.searchParams.get("format"),
      "json"
    );

    assert.equal(result.status, "success");

    assert.equal(
      result.refundReferenceId,
      "REFUND-REFERENCE-123"
    );

    assert.equal(
      result.refundTransactionId,
      "HMR123456789012345678901234"
    );
  }
);

test(
  "rejects a refund response without a reference",
  async () => {
    const client = createSslCommerzClient(
      async () =>
        jsonResponse({
          APIConnect: "DONE",
          bank_tran_id: "BANK123456789",
          status: "success",
        }),
      sandboxConfig
    );

    await assert.rejects(() =>
      client.initiateRefund({
        bankTransactionId: "BANK123456789",
        refundTransactionId:
          "HMR123456789012345678901234",
        amount: 100,
        remarks: "Customer refund",
      })
    );
  }
);

test(
  "rejects a failed refund API authentication",
  async () => {
    const client = createSslCommerzClient(
      async () =>
        jsonResponse({
          APIConnect: "FAILED",
          status: "failed",
          errorReason: "Authentication failed.",
        }),
      sandboxConfig
    );

    await assert.rejects(() =>
      client.initiateRefund({
        bankTransactionId: "BANK123456789",
        refundTransactionId:
          "HMR123456789012345678901234",
        amount: 100,
        remarks: "Customer refund",
      })
    );
  }
);

test(
  "rejects invalid refund transaction IDs and amounts",
  async () => {
    const client = createSslCommerzClient(
      async () =>
        jsonResponse({
          APIConnect: "DONE",
          bank_tran_id: "BANK123456789",
          refund_ref_id: "REFUND-123",
          status: "success",
        }),
      sandboxConfig
    );

    await assert.rejects(() =>
      client.initiateRefund({
        bankTransactionId: "BANK123456789",
        refundTransactionId: "X".repeat(31),
        amount: 100,
        remarks: "Customer refund",
      })
    );

    await assert.rejects(() =>
      client.initiateRefund({
        bankTransactionId: "BANK123456789",
        refundTransactionId:
          "HMR123456789012345678901234",
        amount: 100.001,
        remarks: "Customer refund",
      })
    );

    await assert.rejects(() =>
      client.initiateRefund({
        bankTransactionId: "",
        refundTransactionId:
          "HMR123456789012345678901234",
        amount: 100,
        remarks: "Customer refund",
      })
    );
  }
);

// --------------------------------------------------
// REFUND QUERY TESTS
// --------------------------------------------------

test(
  "queries an SSLCommerz refund and parses refunded status",
  async () => {
    let requestedUrl = "";

    const client = createSslCommerzClient(
      async (input) => {
        requestedUrl = String(input);

        return jsonResponse({
          APIConnect: "DONE",
          bank_tran_id: "BANK123456789",
          tran_id: "HMS123456789012345678901234",
          refund_ref_id: "REFUND-REFERENCE-123",
          initiated_on: "2026-12-24 10:00:00",
          refunded_on: "2026-12-24 12:00:00",
          status: "refunded",
        });
      },
      sandboxConfig
    );

    const result =
      await client.queryRefund({
        refundReferenceId: "REFUND-REFERENCE-123",
        bankTransactionId: "BANK123456789",
      });

    const url = new URL(requestedUrl);

    assert.equal(
      url.pathname,
      "/validator/api/merchantTransIDvalidationAPI.php"
    );

    assert.equal(
      url.searchParams.get("refund_ref_id"),
      "REFUND-REFERENCE-123"
    );

    assert.equal(
      url.searchParams.get("store_id"),
      "testbox"
    );

    assert.equal(
      url.searchParams.get("format"),
      "json"
    );

    assert.deepEqual(result, {
      refundReferenceId: "REFUND-REFERENCE-123",
      bankTransactionId: "BANK123456789",
      status: "refunded",
      initiatedAt: "2026-12-24 10:00:00",
      refundedAt: "2026-12-24 12:00:00",
      errorReason: null,
    });
  }
);

test(
  "preserves processing and cancelled refund statuses",
  async () => {
    for (const status of [
      "processing",
      "cancelled",
    ] as const) {
      const client = createSslCommerzClient(
        async () =>
          jsonResponse({
            APIConnect: "DONE",
            bank_tran_id: "BANK123456789",
            refund_ref_id: "REFUND-REFERENCE-123",
            status,
          }),
        sandboxConfig
      );

      const result =
        await client.queryRefund({
          refundReferenceId: "REFUND-REFERENCE-123",
          bankTransactionId: "BANK123456789",
        });

      assert.equal(result.status, status);
    }
  }
);

test(
  "rejects refund query reference and bank transaction mismatches",
  async () => {
    const referenceMismatchClient =
      createSslCommerzClient(
        async () =>
          jsonResponse({
            APIConnect: "DONE",
            bank_tran_id: "BANK123456789",
            refund_ref_id: "OTHER-REFUND-123",
            status: "refunded",
          }),
        sandboxConfig
      );

    await assert.rejects(() =>
      referenceMismatchClient.queryRefund({
        refundReferenceId: "REFUND-REFERENCE-123",
        bankTransactionId: "BANK123456789",
      })
    );

    const bankMismatchClient =
      createSslCommerzClient(
        async () =>
          jsonResponse({
            APIConnect: "DONE",
            bank_tran_id: "OTHERBANK123",
            refund_ref_id: "REFUND-REFERENCE-123",
            status: "refunded",
          }),
        sandboxConfig
      );

    await assert.rejects(() =>
      bankMismatchClient.queryRefund({
        refundReferenceId: "REFUND-REFERENCE-123",
        bankTransactionId: "BANK123456789",
      })
    );
  }
);