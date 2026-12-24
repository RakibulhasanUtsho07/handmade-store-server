import { test } from "node:test";
import assert from "node:assert/strict";
import type { TokenPayload } from "google-auth-library";

import {
  createGoogleIdentityVerifier,
  createGoogleLoginService,
  parseGoogleIdentity,
  type GoogleAuthRepository,
  type GoogleIdentity,
} from "../src/services/google-auth.service.js";
import type { UserRole } from "../src/models/user.model.js";
import { AppError } from "../src/utils/appError.js";

interface TestUser {
  _id: { toString(): string };
  name: string;
  email: string;
  role: UserRole;
  isBlocked: boolean;
  sessionVersion?: number;
  googleId?: string;
}

const identity: GoogleIdentity = {
  subject: "google-subject-123",
  email: "verified@example.com",
  name: "Verified Customer",
};

const makeUser = (
  overrides: Partial<TestUser> = {}
): TestUser => ({
  _id: { toString: () => "507f1f77bcf86cd799439011" },
  name: "Existing Account",
  email: identity.email,
  role: "customer",
  isBlocked: false,
  sessionVersion: 3,
  ...overrides,
});

const createRepository = (initialUsers: TestUser[] = []) => {
  const users = [...initialUsers];

  const repository: GoogleAuthRepository = {
    findByGoogleId: async (googleId) =>
      users.find((user) => user.googleId === googleId) ?? null,

    findByEmail: async (email) =>
      users.find((user) => user.email === email) ?? null,

    linkGoogleId: async (userId, googleId) => {
      const index = users.findIndex(
        (user) => user._id.toString() === userId
      );
      const user = users[index];

      if (
        index < 0 ||
        !user ||
        (user.googleId !== undefined && user.googleId !== googleId)
      ) {
        return null;
      }

      const linked = { ...user, googleId };
      users[index] = linked;
      return linked;
    },

    createCustomer: async (googleIdentity) => {
      const created = makeUser({
        _id: {
          toString: () => "507f1f77bcf86cd799439012",
        },
        name: googleIdentity.name,
        email: googleIdentity.email,
        googleId: googleIdentity.subject,
        role: "customer",
        sessionVersion: 0,
      });
      users.push(created);
      return created;
    },
  };

  return { repository, users };
};

const createService = (
  repository: GoogleAuthRepository,
  verifyIdentity: (token: string) => Promise<GoogleIdentity> =
    async () => identity
) => createGoogleLoginService({ repository, verifyIdentity });

test("parses a verified Google identity and normalizes its email", () => {
  const parsed = parseGoogleIdentity({
    sub: "google-subject",
    email: "  Verified@Example.com ",
    email_verified: true,
    name: "Verified Person",
  } as unknown as TokenPayload);

  assert.deepEqual(parsed, {
    subject: "google-subject",
    email: "verified@example.com",
    name: "Verified Person",
  });
});

test("rejects Google identities without a verified email", () => {
  assert.throws(
    () =>
      parseGoogleIdentity({
        sub: "google-subject",
        email: "user@example.com",
        email_verified: false,
      } as TokenPayload),
    (error: unknown) =>
      error instanceof AppError && error.statusCode === 401
  );
});

test("rejects incomplete Google identity claims", () => {
  assert.throws(
    () =>
      parseGoogleIdentity({
        email: "user@example.com",
        email_verified: true,
      } as TokenPayload),
    (error: unknown) =>
      error instanceof AppError && error.statusCode === 401
  );
});

test("logs in an existing Google-linked account without changing its profile", async () => {
  const linked = makeUser({
    googleId: identity.subject,
    role: "seller",
    name: "Seller Display Name",
  });
  const { repository } = createRepository([linked]);
  let emailLookupCalled = false;

  const baseRepository = repository;
  const wrappedRepository: GoogleAuthRepository = {
    ...baseRepository,
    findByEmail: async () => {
      emailLookupCalled = true;
      return null;
    },
  };

  const result = await createService(wrappedRepository)("valid-google-id-token");

  assert.equal(result.user.id, linked._id.toString());
  assert.equal(result.user.role, "seller");
  assert.equal(result.user.name, "Seller Display Name");
  assert.equal(result.sessionVersion, 3);
  assert.equal(emailLookupCalled, false);
});

test("links a verified Google identity to an existing account without changing its role", async () => {
  const existing = makeUser({ role: "admin" });
  const { repository, users } = createRepository([existing]);

  const result = await createService(repository)("valid-google-id-token");

  assert.equal(result.user.id, existing._id.toString());
  assert.equal(result.user.role, "admin");
  assert.equal(users[0]?.googleId, identity.subject);
});

test("creates a new customer account for a first-time Google sign-in", async () => {
  const { repository, users } = createRepository();

  const result = await createService(repository)("valid-google-id-token");

  assert.equal(result.user.role, "customer");
  assert.equal(result.user.email, identity.email);
  assert.equal(result.user.name, identity.name);
  assert.equal(result.sessionVersion, 0);
  assert.equal(users.length, 1);
  assert.equal(users[0]?.googleId, identity.subject);
});

test("rejects a blocked Google-linked account", async () => {
  const blocked = makeUser({
    googleId: identity.subject,
    isBlocked: true,
  });
  const { repository } = createRepository([blocked]);

  await assert.rejects(
    () => createService(repository)("valid-google-id-token"),
    (error: unknown) =>
      error instanceof AppError && error.statusCode === 403
  );
});

test("rejects linking an email already attached to another Google identity", async () => {
  const existing = makeUser({ googleId: "different-google-subject" });
  const { repository } = createRepository([existing]);

  await assert.rejects(
    () => createService(repository)("valid-google-id-token"),
    (error: unknown) =>
      error instanceof AppError && error.statusCode === 409
  );
});

test("recovers when another request links the same Google identity concurrently", async () => {
  const existing = makeUser();
  const linked = makeUser({ googleId: identity.subject });
  const { repository } = createRepository([linked]);
  const raceRepository: GoogleAuthRepository = {
    ...repository,
    findByEmail: async () => existing,
    linkGoogleId: async () => null,
  };

  const result = await createService(raceRepository)("valid-google-id-token");

  assert.equal(result.user.id, linked._id.toString());
});

test("rejects an empty ID token before calling the identity verifier", async () => {
  const { repository } = createRepository();
  let verifierCalled = false;

  const service = createService(repository, async () => {
    verifierCalled = true;
    return identity;
  });

  await assert.rejects(
    () => service(" "),
    (error: unknown) =>
      error instanceof AppError && error.statusCode === 400
  );

  assert.equal(verifierCalled, false);
});

test("does not create an account when identity verification fails", async () => {
  const { repository, users } = createRepository();
  const service = createService(repository, async () => {
    throw new AppError(401, "Google identity token is invalid or expired.");
  });

  await assert.rejects(
    () => service("invalid-token"),
    (error: unknown) =>
      error instanceof AppError && error.statusCode === 401
  );

  assert.equal(users.length, 0);
});


test("verifies the Google ID token against the configured OAuth client audience", async () => {
  let receivedToken = "";
  let receivedAudience = "";

  const verifyIdentity = createGoogleIdentityVerifier(
    "handmade-store-web-client-id",
    async (idToken, audience) => {
      receivedToken = idToken;
      receivedAudience = audience;
      return {
        sub: "google-subject-verified",
        email: "verified@example.com",
        email_verified: true,
        name: "Verified User",
      } as TokenPayload;
    }
  );

  const verified = await verifyIdentity("signed-google-id-token");

  assert.equal(receivedToken, "signed-google-id-token");
  assert.equal(receivedAudience, "handmade-store-web-client-id");
  assert.equal(verified.subject, "google-subject-verified");
});

test("returns service unavailable when Google OAuth is not configured", async () => {
  let verifierCalled = false;
  const verifyIdentity = createGoogleIdentityVerifier(
    undefined,
    async () => {
      verifierCalled = true;
      return undefined;
    }
  );

  await assert.rejects(
    () => verifyIdentity("signed-google-id-token"),
    (error: unknown) =>
      error instanceof AppError && error.statusCode === 503
  );

  assert.equal(verifierCalled, false);
});

test("normalizes Google token verification failures to unauthorized", async () => {
  const verifyIdentity = createGoogleIdentityVerifier(
    "handmade-store-web-client-id",
    async () => {
      throw new Error("Google certificate endpoint unavailable");
    }
  );

  await assert.rejects(
    () => verifyIdentity("invalid-token"),
    (error: unknown) =>
      error instanceof AppError && error.statusCode === 401
  );
});


test("does not link a Google identity to a blocked email account", async () => {
  const blocked = makeUser({ isBlocked: true });
  const { repository } = createRepository([blocked]);
  let linkCalled = false;

  const guardedRepository: GoogleAuthRepository = {
    ...repository,
    linkGoogleId: async () => {
      linkCalled = true;
      return null;
    },
  };

  await assert.rejects(
    () => createService(guardedRepository)("valid-google-id-token"),
    (error: unknown) =>
      error instanceof AppError && error.statusCode === 403
  );

  assert.equal(linkCalled, false);
});
