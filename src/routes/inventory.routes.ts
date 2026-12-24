import {Router} from "express";
import type {RequestHandler} from "express";
import {inventoryControllers,type InventoryControllers} from "../controllers/inventory.controller.js";
import {verifyToken} from "../middleware/verifyToken.middleware.js";
import {verifyRole} from "../middleware/verifyRole.middleware.js";
import {validateBody,validateParams,validateQuery} from "../middleware/validateBody.middleware.js";
import {inventoryMovementsQuerySchema,stockAdjustmentParamsSchema,stockAdjustmentSchema} from "../validators/inventory.validators.js";
export const createInventoryRouter=(controllers:InventoryControllers=inventoryControllers,authenticate:RequestHandler=verifyToken)=>{
 const router=Router();
 router.get("/inventory/movements",authenticate,verifyRole("seller","admin"),validateQuery(inventoryMovementsQuerySchema),controllers.listMovements);
 router.post("/products/:productId/stock-adjustments",authenticate,verifyRole("seller"),validateParams(stockAdjustmentParamsSchema),validateBody(stockAdjustmentSchema),controllers.adjustStock);
 return router;
};
export default createInventoryRouter();
