export const sendSuccess = (c, data, message, statusCode = 200, pagination) => {
    const response = {
        success: true,
        message,
        data,
        ...(pagination && { pagination }),
    };
    return c.json(response, statusCode);
};
export const sendError = (c, message, error, statusCode = 500) => {
    const response = {
        success: false,
        message,
        ...(error && { error }),
    };
    return c.json(response, statusCode);
};
