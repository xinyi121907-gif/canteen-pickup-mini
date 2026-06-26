import express from 'express';
import cors from 'cors';
import path from 'path';
import { config } from './config';
import { errorHandler } from './middleware/error-handler';
import dishRoutes from './routes/dish.routes';
import orderRoutes from './routes/order.routes';
import adminRoutes from './routes/admin.routes';

/**
 * 创建并配置 Express 应用
 */
export function createApp() {
  const app = express();

  // ---- 基础中间件 ----

  // CORS: 允许前端开发服务器
  app.use(
    cors({
      origin: config.corsOrigin,
      methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'X-Device-Id', 'X-Admin-Token'],
      credentials: true,
    })
  );

  // JSON 请求体解析
  app.use(express.json());

  // 上传文件静态服务
  app.use('/uploads', express.static(path.join(__dirname, '..', 'uploads')));

  // 请求日志（开发环境）
  if (config.nodeEnv === 'development') {
    app.use((req, _res, next) => {
      console.log(`[${new Date().toISOString()}] ${req.method} ${req.url}`);
      next();
    });
  }

  // ---- 路由挂载 ----

  // 公共路由
  app.use('/api', dishRoutes);
  app.use('/api', orderRoutes);

  // 管理路由（含 /api/admin/login 公开接口）
  app.use('/api', adminRoutes);

  // ---- 全局错误处理（放在最后） ----
  app.use(errorHandler);

  return app;
}
