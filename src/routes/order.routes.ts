import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { generatePickupNo } from '../utils/pickup-no';
import { BadRequestError, NotFoundError } from '../middleware/error-handler';

const router = Router();

// ===== 请求校验 Schema =====

const createOrderSchema = z.object({
  deviceId: z.string().min(1, '设备标识不能为空'),
  items: z
    .array(
      z.object({
        dishId: z.number().int().positive('菜品ID必须为正整数'),
        quantity: z.number().int().min(1, '数量至少为1').max(99, '单次最多99份'),
      })
    )
    .min(1, '购物车不能为空'),
});

// ===== 辅助函数 =====

function formatOrder(order: any) {
  return {
    orderId: order.id,
    pickupNo: order.pickupNo,
    deviceId: order.deviceId,
    status: order.status,
    totalAmount: order.totalAmount,
    createdAt: order.createdAt instanceof Date ? order.createdAt.toISOString() : order.createdAt,
    updatedAt: order.updatedAt instanceof Date ? order.updatedAt.toISOString() : order.updatedAt,
    items: order.items.map((item: any) => ({
      dishId: item.dishId,
      dishName: item.dishName,
      price: item.price,
      quantity: item.quantity,
    })),
  };
}

/**
 * POST /api/orders — 创建订单（扣库存、生成取餐号）
 * Body: { deviceId, items: [{ dishId, quantity }] }
 */
router.post('/orders', async (req: Request, res: Response, next: NextFunction) => {
  try {
    // 1. 校验请求体
    const parseResult = createOrderSchema.safeParse(req.body);
    if (!parseResult.success) {
      throw new BadRequestError(
        'VALIDATION_ERROR',
        '请求参数校验失败',
        parseResult.error.errors
      );
    }

    const { deviceId, items } = parseResult.data;

    // 2. 查询菜品信息（事务外初筛）
    const dishIds = items.map((i) => i.dishId);
    const dishes = await prisma.dish.findMany({
      where: { id: { in: dishIds }, isAvailable: true },
    });

    const dishMap = new Map(dishes.map((d) => [d.id, d]));

    // 检查所有菜品是否存在且上架
    for (const item of items) {
      const dish = dishMap.get(item.dishId);
      if (!dish) {
        throw new BadRequestError(
          'DISH_NOT_FOUND',
          `菜品 #${item.dishId} 不存在或已下架`
        );
      }
    }

    // 3. 事务：原子扣库存 + 创建订单
    const order = await prisma.$transaction(async (tx) => {
      // 3a. 逐条原子扣减库存
      const insufficientItems: Array<{
        dishId: number;
        dishName: string;
        available: number;
        requested: number;
      }> = [];

      for (const item of items) {
        const dish = dishMap.get(item.dishId)!;

        const result = await tx.dish.updateMany({
          where: {
            id: item.dishId,
            stock: { gte: item.quantity },
          },
          data: {
            stock: { decrement: item.quantity },
          },
        });

        if (result.count === 0) {
          // 库存不足：查询当前实际库存
          const currentDish = await tx.dish.findUnique({
            where: { id: item.dishId },
            select: { stock: true },
          });
          insufficientItems.push({
            dishId: item.dishId,
            dishName: dish.name,
            available: currentDish?.stock ?? 0,
            requested: item.quantity,
          });
        }
      }

      // 3b. 库存不足 → 事务回滚
      if (insufficientItems.length > 0) {
        throw new BadRequestError(
          'INSUFFICIENT_STOCK',
          '以下菜品库存不足，请调整数量后重试',
          insufficientItems
        );
      }

      // 3c. 生成取餐号（事务内执行，保证唯一性）
      const pickupNo = await generatePickupNo(tx);

      // 3d. 计算总金额
      const totalAmount = items.reduce((sum, item) => {
        return sum + dishMap.get(item.dishId)!.price * item.quantity;
      }, 0);

      // 3e. 创建订单 + 订单明细
      const newOrder = await tx.order.create({
        data: {
          pickupNo,
          deviceId,
          status: 'preparing',
          totalAmount: Math.round(totalAmount * 100) / 100, // 避免浮点精度问题
          items: {
            create: items.map((item) => ({
              dishId: item.dishId,
              dishName: dishMap.get(item.dishId)!.name,
              price: dishMap.get(item.dishId)!.price,
              quantity: item.quantity,
            })),
          },
        },
        include: { items: true },
      });

      return newOrder;
    });

    // 4. 返回订单详情
    res.status(201).json({
      data: formatOrder(order),
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/orders?deviceId=xxx — 获取顾客订单记录
 * Query: ?deviceId=xxx&status=preparing&page=1&pageSize=20
 */
router.get('/orders', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { deviceId, status, page: pageStr, pageSize: pageSizeStr } = req.query;

    if (!deviceId || typeof deviceId !== 'string') {
      throw new BadRequestError(
        'DEVICE_ID_REQUIRED',
        '缺少设备标识参数 deviceId'
      );
    }

    const page = Math.max(1, parseInt(pageSizeStr as string, 10) || 1);
    const pageSize = Math.min(50, Math.max(1, parseInt(pageSizeStr as string, 10) || 20));
    const skip = (page - 1) * pageSize;

    const where: any = { deviceId };
    if (status && typeof status === 'string' && ['preparing', 'ready', 'picked'].includes(status)) {
      where.status = status;
    }

    const [orders, total] = await Promise.all([
      prisma.order.findMany({
        where,
        include: { items: true },
        orderBy: { createdAt: 'desc' },
        skip,
        take: pageSize,
      }),
      prisma.order.count({ where }),
    ]);

    res.json({
      data: orders.map(formatOrder),
      pagination: {
        page,
        pageSize,
        total,
        totalPages: Math.ceil(total / pageSize),
      },
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/orders/:id — 获取单个订单详情
 */
router.get('/orders/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) {
      throw new NotFoundError('订单');
    }

    const order = await prisma.order.findUnique({
      where: { id },
      include: { items: true },
    });

    if (!order) {
      throw new NotFoundError('订单');
    }

    res.json({
      data: formatOrder(order),
    });
  } catch (err) {
    next(err);
  }
});

export default router;
