import type { ErrorRequestHandler } from "express";

function describeError(error: unknown): {
  name: string;
  message: string;
  stack?: string;
} {
  if (error instanceof Error) {
    return {
      name: error.name,
      message: error.message,
      ...(error.stack ? { stack: error.stack } : {}),
    };
  }

  return {
    name: typeof error,
    message: String(error),
  };
}

export const errorHandler: ErrorRequestHandler = (
  error,
  req,
  res,
  next
) => {
  if (res.headersSent) {
    return next(error);
  }

  const candidateStatus =
    typeof error === "object" &&
    error !== null &&
    "statusCode" in error
      ? error.statusCode
      : undefined;

  const statusCode =
    typeof candidateStatus === "number" &&
    Number.isInteger(candidateStatus) &&
    candidateStatus >= 400 &&
    candidateStatus <= 599
      ? candidateStatus
      : 500;

  // Keep internal exception details out of the HTTP response, but never
  // discard them. The route template avoids logging personal request data.
  if (statusCode >= 500) {
    const details = describeError(error);
    const route =
      req.baseUrl + (req.route?.path ? String(req.route.path) : "");

    console.error("[api:error]", {
      method: req.method,
      route: route || "unmatched",
      statusCode,
      ...details,
    });
  }

  const message =
    statusCode >= 500
      ? "Internal server error"
      : error instanceof Error
        ? error.message
        : "Request failed";

  res.status(statusCode).json({
    success: false,
    message,
  });
};
