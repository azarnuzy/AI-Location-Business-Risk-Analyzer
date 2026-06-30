import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
}

export interface ApiResponse<T = any> {
  success: boolean;
  message?: string;
  data?: T;
  pagination?: PaginationMeta;
  error?: string | any;
}

export const sendSuccess = <T>(
  c: Context,
  data: T,
  message?: string,
  statusCode: ContentfulStatusCode = 200,
  pagination?: PaginationMeta,
) => {
  const response: ApiResponse<T> = {
    success: true,
    message,
    data,
    ...(pagination && { pagination }),
  };
  return c.json(response, statusCode);
};

export const sendError = (
  c: Context,
  message: string,
  error?: any,
  statusCode: ContentfulStatusCode = 500,
) => {
  const response: ApiResponse = {
    success: false,
    message,
    ...(error && { error }),
  };
  return c.json(response, statusCode);
};

