import mongoose from "mongoose";
import { env } from "./env.js";
const databaseStates = {
    0: "disconnected",
    1: "connected",
    2: "connecting",
    3: "disconnecting",
};
export const getDatabaseStatus = () => {
    return databaseStates[mongoose.connection.readyState] ?? "unknown";
};
export const connectDB = async () => {
    if (!env.MONGODB_URI) {
        if (env.NODE_ENV === "production") {
            throw new Error("MONGODB_URI is required in production.");
        }
        console.warn("MongoDB is not configured yet.");
        return false;
    }
    await mongoose.connect(env.MONGODB_URI, {
        serverSelectionTimeoutMS: 10000,
    });
    console.log("MongoDB connected successfully.");
    return true;
};
//# sourceMappingURL=db.js.map