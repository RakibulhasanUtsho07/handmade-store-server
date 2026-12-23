import mongoose from "mongoose";
import app from "./app.js";
import { env } from "./config/env.js";
import { connectDB } from "./config/db.js";
const startServer = async () => {
    try {
        console.log("Starting Handmade Store API...");
        await connectDB();
        const server = app.listen(env.PORT, () => {
            console.log("-----------------------------------");
            console.log("Handmade Store API is running");
            console.log(`URL: http://localhost:${env.PORT}`);
            console.log(`Environment: ${env.NODE_ENV}`);
            console.log("-----------------------------------");
        });
        const shutdown = (signal) => {
            console.log(`${signal} received. Shutting down...`);
            server.close(async (error) => {
                try {
                    await mongoose.connection.close();
                    if (error) {
                        console.error("Server shutdown error:", error);
                        process.exitCode = 1;
                        return;
                    }
                    console.log("Server shutdown successfully.");
                }
                catch (shutdownError) {
                    console.error("Database shutdown error:", shutdownError);
                    process.exitCode = 1;
                }
            });
        };
        process.once("SIGINT", () => shutdown("SIGINT"));
        process.once("SIGTERM", () => shutdown("SIGTERM"));
    }
    catch (error) {
        console.error("Server startup failed:", error);
        process.exitCode = 1;
    }
};
startServer();
//# sourceMappingURL=server.js.map