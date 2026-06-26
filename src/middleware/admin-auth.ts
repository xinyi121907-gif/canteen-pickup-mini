import { Request, Response, NextFunction } from 'express';
import { verifyAdminToken } from '../utils/token';

/**
 * 管理员认证中间件
 * 校验请求头中的 X-Admin-Token
 */
export function adminAuth(req: Request, res: Response, next: NextFunction): void {
  const token = req.headers['x-admin-token'] as string | undefined;

  if (!token) {
    res.status(401).json({
      error: 'UNAUTHORIZED',
      message: '缺少管理员认证令牌（X-Admin-Token）',
    });
    return;
  }

  const payload = verifyAdminToken(token);

  if (!payload) {
    res.status(401).json({
      error: 'UNAUTHORIZED',
      message: '令牌无效或已过期，请重新登录',
    });
    return;
  }

  // 挂载 admin 信息到请求上下文
  (req as any).admin = payload;
  next();
}
