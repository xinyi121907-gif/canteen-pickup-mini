import { Router, Request, Response, NextFunction } from 'express';
import { prisma } from '../lib/prisma';
import { NotFoundError } from '../middleware/error-handler';

const router = Router();

/**
 * GET /api/health — 健康检查
 */
router.get('/health', (_req: Request, res: Response) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
  });
});

/**
 * GET /api/categories — 获取分类列表
 */
router.get('/categories', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const categories = await prisma.category.findMany({
      orderBy: { sortOrder: 'asc' },
      include: {
        _count: {
          select: { dishes: { where: { isAvailable: true } } },
        },
      },
    });

    res.json({
      data: categories.map((c) => ({
        id: c.id,
        name: c.name,
        sortOrder: c.sortOrder,
        dishCount: c._count.dishes,
      })),
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/dishes — 菜品列表
 * Query: ?categoryId=1&keyword=红烧
 */
router.get('/dishes', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { categoryId, keyword } = req.query;

    const where: any = { isAvailable: true };

    if (categoryId) {
      const catId = parseInt(categoryId as string, 10);
      if (!isNaN(catId)) {
        where.categoryId = catId;
      }
    }

    if (keyword && typeof keyword === 'string' && keyword.trim()) {
      where.name = { contains: keyword.trim() };
    }

    const dishes = await prisma.dish.findMany({
      where,
      include: {
        category: { select: { id: true, name: true } },
      },
      orderBy: [{ categoryId: 'asc' }, { id: 'asc' }],
    });

    res.json({
      data: dishes.map((d) => ({
        id: d.id,
        name: d.name,
        price: d.price,
        image: d.image,
        imageUrl: d.imageUrl,
        aiImageCacheUrl: d.aiImageCacheUrl,
        aiImageQuery: (d as any).aiImageQuery || null,
        categoryId: d.categoryId,
        categoryName: d.category.name,
        stock: d.stock,
        isAvailable: d.isAvailable,
      })),
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/dishes/:id — 菜品详情
 */
router.get('/dishes/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) {
      throw new NotFoundError('菜品');
    }

    const dish = await prisma.dish.findUnique({
      where: { id },
      include: {
        category: { select: { id: true, name: true } },
      },
    });

    if (!dish) {
      throw new NotFoundError('菜品');
    }

    res.json({
      data: {
        id: dish.id,
        name: dish.name,
        price: dish.price,
        image: dish.image,
        imageUrl: dish.imageUrl,
        aiImageCacheUrl: dish.aiImageCacheUrl,
        aiImageQuery: (dish as any).aiImageQuery || null,
        categoryId: dish.categoryId,
        categoryName: dish.category.name,
        stock: dish.stock,
        isAvailable: dish.isAvailable,
        createdAt: dish.createdAt.toISOString(),
      },
    });
  } catch (err) {
    next(err);
  }
});

export default router;
