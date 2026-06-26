import { createApp } from './app';
import { config } from './config';
import { prisma } from './lib/prisma';

async function main() {
  const app = createApp();

  // 验证数据库连接
  try {
    await prisma.$connect();
    console.log('✅ 数据库连接成功');
  } catch (err) {
    console.error('❌ 数据库连接失败:', err);
    process.exit(1);
  }

  // 启动服务器
  const server = app.listen(config.port, () => {
    console.log('╔════════════════════════════════════════════╗');
    console.log('║   🍽️  食堂点餐取餐小程序 — 后端服务        ║');
    console.log('╠════════════════════════════════════════════╣');
    console.log(`║   地址: http://localhost:${config.port}              ║`);
    console.log(`║   环境: ${config.nodeEnv.padEnd(27)}║`);
    console.log('║                                            ║');
    console.log('║   API 端点:                                ║');
    console.log('║   GET  /api/health     健康检查            ║');
    console.log('║   GET  /api/categories 分类列表            ║');
    console.log('║   GET  /api/dishes     菜品列表            ║');
    console.log('║   GET  /api/dishes/:id 菜品详情            ║');
    console.log('║   POST /api/orders     创建订单            ║');
    console.log('║   GET  /api/orders     订单记录            ║');
    console.log('║   GET  /api/orders/:id 订单详情            ║');
    console.log('║   POST /api/admin/login  管理员登录        ║');
    console.log('║   GET  /api/admin/orders 所有订单          ║');
    console.log('║   PATCH /api/admin/orders/:id/status       ║');
    console.log('╚════════════════════════════════════════════╝');
  });

  // 优雅关闭
  const shutdown = async (signal: string) => {
    console.log(`\n🛑 收到 ${signal} 信号，正在关闭服务器...`);
    server.close(() => {
      console.log('✅ HTTP 服务器已关闭');
    });
    await prisma.$disconnect();
    console.log('✅ 数据库连接已关闭');
    process.exit(0);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('启动失败:', err);
  process.exit(1);
});
