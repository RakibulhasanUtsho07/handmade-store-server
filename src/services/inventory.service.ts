import {randomUUID} from "node:crypto";
import mongoose,{Types} from "mongoose";
import InventoryMovement from "../models/inventory-movement.model.js";
import Product from "../models/product.model.js";
import type {InventoryMovementAction,InventoryMovementRecord} from "../models/inventory-movement.model.js";
import type {UserRole} from "../models/user.model.js";
import {AppError} from "../utils/appError.js";
import {recordInventoryMovement} from "./inventory-ledger.service.js";
import type {InventoryMovementsQuery,StockAdjustmentInput} from "../validators/inventory.validators.js";
export interface InventoryMovementResponse {
 id:string;productId:string;productName:string;sellerId:string;actorId:string|null;orderId:string|null;
 action:InventoryMovementAction;quantityChange:number;stockBefore:number;stockAfter:number;reason:string;createdAt:Date;
}
export interface InventoryMovementsResult {movements:InventoryMovementResponse[];pagination:{page:number;limit:number;total:number;totalPages:number};}
export interface StockAdjustmentResult {movement:InventoryMovementResponse;}
export interface InventoryService {
 adjustStock(sellerId:string,productId:string,input:StockAdjustmentInput):Promise<StockAdjustmentResult>;
 listMovements(actorId:string,role:UserRole,query:InventoryMovementsQuery):Promise<InventoryMovementsResult>;
}
const toResponse=(m:InventoryMovementRecord&{_id:Types.ObjectId}):InventoryMovementResponse=>({
 id:m._id.toString(),productId:m.productId.toString(),productName:m.productName,sellerId:m.sellerId.toString(),
 actorId:m.actorId?.toString()??null,orderId:m.orderId?.toString()??null,action:m.action,
 quantityChange:m.quantityChange,stockBefore:m.stockBefore,stockAfter:m.stockAfter,reason:m.reason,
 createdAt:m.createdAt??m._id.getTimestamp(),
});
const validateActor=(id:string,role:UserRole):Types.ObjectId=>{
 if(!Types.ObjectId.isValid(id))throw new AppError(401,"Authentication required.");
 if(role!=="seller"&&role!=="admin")throw new AppError(403,"Seller or admin access is required.");
 return new Types.ObjectId(id);
};
export const createInventoryService=():InventoryService=>({
 async adjustStock(sellerId,productId,input){
  if(!Types.ObjectId.isValid(sellerId))throw new AppError(401,"Authentication required.");
  if(!Types.ObjectId.isValid(productId))throw new AppError(400,"Invalid product ID.");
  if(!Number.isSafeInteger(input.quantityChange)||input.quantityChange===0)throw new AppError(400,"Quantity change must be a non-zero safe integer.");
  const sellerIdObject=new Types.ObjectId(sellerId),productIdObject=new Types.ObjectId(productId),eventKey="manual:"+randomUUID();
  await InventoryMovement.init();
  const session=await mongoose.startSession();let result:StockAdjustmentResult|null=null;
  try{
   await session.withTransaction(async()=>{
    result=null;
    const product=await Product.findOne({_id:productIdObject,sellerId:sellerIdObject}).session(session);
    if(!product)throw new AppError(404,"Product not found or you do not own this product.");
    const before=product.stock,after=before+input.quantityChange;
    if(!Number.isSafeInteger(after)||after<0)throw new AppError(409,"Stock adjustment would make inventory negative or exceed the safe quantity limit.");
    const updated=await Product.findOneAndUpdate({_id:productIdObject,sellerId:sellerIdObject,stock:before},{$inc:{stock:input.quantityChange}},{returnDocument:"after",runValidators:true,session});
    if(!updated)throw new AppError(409,"Product stock changed during this adjustment. Refresh and try again.");
    await recordInventoryMovement({productId:productIdObject,productName:product.name,sellerId:sellerIdObject,actorId:sellerIdObject,action:"manual_adjustment",quantityChange:input.quantityChange,stockBefore:before,stockAfter:after,reason:input.reason,eventKey},session);
    const movement=await InventoryMovement.findOne({eventKey}).session(session);
    if(!movement)throw new Error("Stock adjustment audit entry was not created.");
    result={movement:toResponse(movement)};
   });
   if(!result)throw new Error("Stock adjustment completed without an audit entry.");
   return result;
  }finally{await session.endSession();}
 },
 async listMovements(actorId,role,query){
  const actor=validateActor(actorId,role);
  const filter={...(role==="seller"?{sellerId:actor}:{}),...(query.productId?{productId:new Types.ObjectId(query.productId)}:{}),...(query.action?{action:query.action}:{})};
  const [docs,total]=await Promise.all([
   InventoryMovement.find(filter).sort({createdAt:-1,_id:-1}).skip((query.page-1)*query.limit).limit(query.limit).lean(),
   InventoryMovement.countDocuments(filter),
  ]);
  return {movements:docs.map(m=>toResponse(m as InventoryMovementRecord&{_id:Types.ObjectId})),pagination:{page:query.page,limit:query.limit,total,totalPages:Math.ceil(total/query.limit)}};
 },
});
export const inventoryService=createInventoryService();
