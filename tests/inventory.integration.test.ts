import "dotenv/config";import {randomUUID} from "node:crypto";import {test} from "node:test";import assert from "node:assert/strict";import mongoose,{Types} from "mongoose";
import InventoryMovement from "../src/models/inventory-movement.model.js";import Order from "../src/models/order.model.js";import Product from "../src/models/product.model.js";import User from "../src/models/user.model.js";
import {cartService} from "../src/services/cart.service.js";import {createOrder,expirePendingOrders,updateOrderStatus} from "../src/services/order.service.js";import {createProductService} from "../src/services/product.service.js";import {inventoryService} from "../src/services/inventory.service.js";import {createAdminPaymentService} from "../src/services/admin-payment.service.js";import {AppError} from "../src/utils/appError.js";
const DB="hms_inventory_"+randomUUID().replace(/-/g,"").slice(0,18),ADDRESS="Inventory Integration Test, Dhaka, Bangladesh",PHONE="+8801700000000";
test("Inventory ledger records product setup, manual changes and order lifecycle stock transitions",async()=>{
 const uri=process.env.MONGODB_TEST_URI;assert.ok(uri,"MONGODB_TEST_URI is required. Configure it in your local .env file.");
 const users:Types.ObjectId[]=[],products:Types.ObjectId[]=[];let connected=false;
 try{
  await mongoose.connect(uri,{dbName:DB,serverSelectionTimeoutMS:10000,appName:"handmade-store-inventory-integration-tests"});connected=true;assert.equal(mongoose.connection.name,DB);
  await Promise.all([InventoryMovement.init(),Order.init(),Product.init(),User.init()]);
  let seq=0;const run=randomUUID();
  const makeUser=async(role:"customer"|"seller"|"admin")=>{seq++;const u=await User.create({name:"Inventory "+role,email:run+"-"+seq+"@example.test",role,isBlocked:false});users.push(u._id);return u;};
  const seller=await makeUser("seller"),admin=await makeUser("admin"),customer=await makeUser("customer");
  const p=await createProductService().createProduct(seller._id.toString(),{name:"Inventory Ledger Product",description:"Inventory ledger integration product.",category:"inventory-test",price:125.5,stock:5,imageUrl:"https://example.com/inventory-product.jpg"});
  const pid=new Types.ObjectId(p.id);products.push(pid);
  const stock=async()=>{const d=await Product.findById(pid).select("stock").lean();assert.ok(d);return d.stock;};
  const history=async()=>InventoryMovement.find({productId:pid}).sort({createdAt:1,_id:1}).lean();
  const appError=(status:number)=>(e:unknown)=>e instanceof AppError&&e.statusCode===status;
  let rows=await history();assert.equal(rows.length,1);assert.equal(rows[0]?.action,"initial_stock");assert.equal(rows[0]?.stockBefore,0);assert.equal(rows[0]?.stockAfter,5);
  let adjust=await inventoryService.adjustStock(seller._id.toString(),p.id,{quantityChange:4,reason:"Received new materials"});assert.equal(adjust.movement.stockBefore,5);assert.equal(adjust.movement.stockAfter,9);assert.equal(adjust.movement.actorId,seller._id.toString());assert.equal(await stock(),9);
  adjust=await inventoryService.adjustStock(seller._id.toString(),p.id,{quantityChange:-2,reason:"Damaged items removed"});assert.equal(adjust.movement.stockBefore,9);assert.equal(adjust.movement.stockAfter,7);assert.equal(await stock(),7);
  await assert.rejects(()=>inventoryService.adjustStock(seller._id.toString(),p.id,{quantityChange:-8,reason:"Incorrect cycle count"}),appError(409));
  const order=await createOrder(customer._id.toString(),{items:[{productId:p.id,quantity:2}],address:ADDRESS,phone:PHONE});assert.equal(await stock(),5);
  rows=await history();const reserve=rows.find(x=>x.action==="order_reserved");assert.ok(reserve);assert.equal(reserve.quantityChange,-2);assert.equal(reserve.stockBefore,7);assert.equal(reserve.stockAfter,5);assert.equal(reserve.orderId?.toString(),order.id);
  await updateOrderStatus(customer._id.toString(),"customer",order.id,{status:"cancelled"});assert.equal(await stock(),7);
  rows=await history();const cancelled=rows.find(x=>x.action==="order_cancelled");assert.ok(cancelled);assert.equal(cancelled.quantityChange,2);assert.equal(cancelled.stockBefore,5);assert.equal(cancelled.stockAfter,7);
  const expiring=await createOrder(customer._id.toString(),{items:[{productId:p.id,quantity:1}],address:ADDRESS,phone:PHONE});
  await Order.updateOne({_id:expiring.id},{$set:{expiresAt:new Date(Date.now()-60000)}});
  assert.equal(await expirePendingOrders(new Date()),1);assert.equal(await stock(),7);assert.equal(await expirePendingOrders(new Date()),0);
  rows=await history();const expired=rows.find(x=>x.action==="order_expired");assert.ok(expired);assert.equal(expired.quantityChange,1);
  await cartService.addItem(customer._id.toString(),{productId:p.id,quantity:2});const cartOrder=await cartService.checkout(customer._id.toString(),{address:ADDRESS,phone:PHONE});assert.equal(cartOrder.total,251);assert.equal(await stock(),5);
  const riskOrder=await createOrder(customer._id.toString(),{items:[{productId:p.id,quantity:1}],address:ADDRESS,phone:PHONE});
  await Order.updateOne({_id:riskOrder.id},{$set:{"payment.status":"under_review","payment.validationId":"inventory-validation-"+randomUUID(),"payment.riskLevel":1}});
  const paymentService=createAdminPaymentService({gateway:{initiateRefund:async()=>{throw new Error("Refund gateway should not be called.");},queryRefund:async()=>{throw new Error("Refund gateway should not be called.");}}});
  await paymentService.reviewPayment(admin._id.toString(),riskOrder.id,{decision:"reject",note:"Inventory risk review rejection."});assert.equal(await stock(),5);
  rows=await history();const rejected=rows.find(x=>x.action==="payment_review_rejected");assert.ok(rejected);assert.equal(rejected.actorId?.toString(),admin._id.toString());assert.equal(new Set(rows.map(x=>x.eventKey)).size,rows.length);
  const sellerLog=await inventoryService.listMovements(seller._id.toString(),"seller",{page:1,limit:100});
  const adminLog=await inventoryService.listMovements(admin._id.toString(),"admin",{page:1,limit:100});assert.equal(adminLog.pagination.total,sellerLog.pagination.total);
  await assert.rejects(()=>inventoryService.listMovements(customer._id.toString(),"customer",{page:1,limit:25}),appError(403));
 }finally{
  if(connected){await Promise.all([InventoryMovement.deleteMany({sellerId:{$in:users}}),Order.deleteMany({customerId:{$in:users}}),Product.deleteMany({_id:{$in:products}}),User.deleteMany({_id:{$in:users}})]);await mongoose.disconnect();}
 }
});
