import { test } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import app from "../src/app.js";
test("GET /api/health should return API health status", async () => {
    const response = await request(app).get("/api/health");
    assert.equal(response.status, 200);
    assert.equal(response.body.success, true);
    assert.equal(response.body.data.service, "handmade-store-api");
    assert.equal(typeof response.body.data.uptimeSeconds, "number");
});
test("Unknown routes should return 404", async () => {
    const response = await request(app).get("/api/unknown");
    assert.equal(response.status, 404);
    assert.equal(response.body.success, false);
});
//# sourceMappingURL=health.test.js.map