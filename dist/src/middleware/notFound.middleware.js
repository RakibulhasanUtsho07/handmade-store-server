export const notFoundHandler = (req, _res, next) => {
    const error = Object.assign(new Error(`Route not found: ${req.method} ${req.originalUrl}`), { statusCode: 404 });
    next(error);
};
//# sourceMappingURL=notFound.middleware.js.map