import { Request, Response, NextFunction } from 'express';

/**
 * 自定义应用错误类
 */
export class AppError extends Error {
  constructor(
    public statusCode: number,
    public errorCode: string,
    message: string,
    public details?: unknown
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export class NotFoundError extends AppError {
  constructor(resource: string) {
    super(404, `${resource.toUpperCase()}_NOT_FOUND`, `${resource}不存在`);
  }
}

export class BadRequestError extends AppError {
  constructor(errorCode: string, message: string, details?: unknown) {
    super(400, errorCode, message, details);
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = '未授权访问') {
    super(401, 'UNAUTHORIZED', message);
  }
}

/**
 * 全局错误处理中间件
 */
export function errorHandler(
  err: Error,
  req: Request,
  res: Response,
  _next: NextFunction
): void {
  console.error(`[${new Date().toISOString()}] ${req.method} ${req.path}:`, err.message);

  // 已知应用错误
  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      error: err.errorCode,
      message: err.message,
      details: err.details,
    });
    return;
  }

  // Prisma 已知错误
  if (err.constructor?.name === 'PrismaClientKnownRequestError') {
    const prismaErr = err as any;
    if (prismaErr.code === 'P2002') {
      res.status(409).json({
        error: 'DUPLICATE',
        message: '数据冲突，请重试',
      });
      return;
    }
  }

  // Zod 校验错误
  if (err.constructor?.name === 'ZodError') {
    const zodErr = err as any;
    res.status(400).json({
      error: 'VALIDATION_ERROR',
      message: '请求参数校验失败',
      details: zodErr.errors,
    });
    return;
  }

  // 未知错误
  console.error('未捕获错误:', err);
  res.status(500).json({
    error: 'INTERNAL_ERROR',
    message: '服务器内部错误，请稍后重试',
  });
}
