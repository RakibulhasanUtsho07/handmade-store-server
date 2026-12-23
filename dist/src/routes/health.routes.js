import { Router } from "express";
import { getDatabaseStatus } from "../config/db.js";
const router = Router();
router.get("/", (req, res) => {
    res.status(200).json({
        success: true,
        message: "Handmade Store API is running.",
        data: {
            service: "handmade-store-api",
            database: getDatabaseStatus(),
            uptimeSeconds: Math.floor(process.uptime()),
        },
    });
});
export default router;
//# sourceMappingURL=health.routes.js.map