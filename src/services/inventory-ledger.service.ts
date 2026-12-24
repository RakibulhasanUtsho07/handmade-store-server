import type { ClientSession, Types } from "mongoose";
import InventoryMovement, { type InventoryMovementAction } from "../models/inventory-movement.model.js";
export interface RecordInventoryMovementInput {
 productId:Types.ObjectId;productName:string;sellerId:Types.ObjectId;
 actorId?:Types.ObjectId;orderId?:Types.ObjectId;action:InventoryMovementAction;
 quantityChange:number;stockBefore:number;stockAfter:number;reason:string;eventKey:string;
}
export const recordInventoryMovement=async(input:RecordInventoryMovementInput,session:ClientSession):Promise<void>=>{
 if(!Number.isSafeInteger(input.quantityChange)||!Number.isSafeInteger(input.stockBefore)||!Number.isSafeInteger(input.stockAfter)||input.stockBefore<0||input.stockAfter<0||input.stockBefore+input.quantityChange!==input.stockAfter)throw new Error("Inventory movement does not match its stock transition.");
 await InventoryMovement.create([{...input}],{session});
};
