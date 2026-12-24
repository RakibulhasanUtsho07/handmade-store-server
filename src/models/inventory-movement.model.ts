import { Schema, model, Types } from "mongoose";
export const INVENTORY_MOVEMENT_ACTIONS = ["initial_stock","manual_adjustment","order_reserved","order_cancelled","order_expired","seller_declined","payment_review_rejected"] as const;
export type InventoryMovementAction = (typeof INVENTORY_MOVEMENT_ACTIONS)[number];
export interface InventoryMovementRecord {
  productId: Types.ObjectId; productName: string; sellerId: Types.ObjectId;
  actorId?: Types.ObjectId; orderId?: Types.ObjectId; action: InventoryMovementAction;
  quantityChange: number; stockBefore: number; stockAfter: number; reason: string;
  eventKey: string; createdAt?: Date;
}
const safeInteger=(value:number)=>Number.isSafeInteger(value);
const schema=new Schema<InventoryMovementRecord>({
 productId:{type:Schema.Types.ObjectId,ref:"Product",required:true,index:true},
 productName:{type:String,required:true,trim:true,maxlength:120},
 sellerId:{type:Schema.Types.ObjectId,ref:"User",required:true,index:true},
 actorId:{type:Schema.Types.ObjectId,ref:"User"},orderId:{type:Schema.Types.ObjectId,ref:"Order"},
 action:{type:String,enum:[...INVENTORY_MOVEMENT_ACTIONS],required:true},
 quantityChange:{type:Number,required:true,validate:{validator:safeInteger}},
 stockBefore:{type:Number,required:true,min:0,validate:{validator:safeInteger}},
 stockAfter:{type:Number,required:true,min:0,validate:{validator:safeInteger}},
 reason:{type:String,required:true,trim:true,minlength:5,maxlength:300},
 eventKey:{type:String,required:true,trim:true,minlength:8,maxlength:160},
},{timestamps:{createdAt:true,updatedAt:false},versionKey:false});
schema.index({eventKey:1},{unique:true});
schema.index({sellerId:1,createdAt:-1,_id:-1});
schema.index({productId:1,createdAt:-1,_id:-1});
schema.index({orderId:1,action:1});
const InventoryMovement=model<InventoryMovementRecord>("InventoryMovement",schema);
export default InventoryMovement;
