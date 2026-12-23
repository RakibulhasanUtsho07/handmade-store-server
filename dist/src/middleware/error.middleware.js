export const errorHandler = (error, _req, res, next) => {
    if (res.headersSent) {
        return next(error);
    }
    const candidateStatus = typeof error === "object" &&
        error !== null &&
        "statusCode" in error
        ? error.statusCode
        : undefined;
    const statusCode = typeof candidateStatus === "number" &&
        Number.isInteger(candidateStatus) &&
        candidateStatus >= 400 &&
        candidateStatus <= 599
        ? candidateStatus
        : 500;
    const message = statusCode >= 500
        ? "Internal server error"
        : error instanceof Error
            ? error.message
            : "Request failed";
    res.status(statusCode).json({
        success: false,
        message,
    });
};
//# sourceMappingURL=error.middleware.js.map