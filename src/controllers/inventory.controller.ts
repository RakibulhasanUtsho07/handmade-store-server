import type {Request,RequestHandler} from "express";
import {inventoryService,type InventoryService} from "../services/inventory.service.js";
import {AppError} from "../utils/appError.js";
import type {InventoryMovementsQuery,StockAdjustmentInput,StockAdjustmentParams} from "../validators/inventory.validators.js";
const userOf=(req:Request)=>{if(!req.authUser)throw new AppError(401,"Authentication required.");return req.authUser;};
export interface InventoryControllers {adjustStock:RequestHandler;listMovements:RequestHandler;}
export const createInventoryControllers=(service:InventoryService):InventoryControllers=>({
 adjustStock:async(req,res)=>{
  const user=userOf(req);if(user.role!=="seller")throw new AppError(403,"Only sellers can adjust product stock.");
  const {productId}=res.locals.validatedParams as StockAdjustmentParams,input=req.body as StockAdjustmentInput;
  const result=await service.adjustStock(user.id,productId,input);
  res.setHeader("Cache-Control","no-store");res.status(201).json({success:true,message:"Stock adjusted and recorded in the inventory ledger.",data:result});
 },
 listMovements:async(req,res)=>{
  const user=userOf(req),query=res.locals.validatedQuery as InventoryMovementsQuery;
  const result=await service.listMovements(user.id,user.role,query);
  res.setHeader("Cache-Control","no-store");res.status(200).json({success:true,data:result});
 },
});
export const inventoryControllers=createInventoryControllers(inventoryService);
