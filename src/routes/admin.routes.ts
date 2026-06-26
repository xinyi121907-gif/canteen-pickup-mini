import { Router, Request, Response, NextFunction } from 'express';
import { prisma } from '../lib/prisma';
import { adminAuth } from '../middleware/admin-auth';
import { generateAdminToken } from '../utils/token';
import { config } from '../config';
import { BadRequestError, NotFoundError, UnauthorizedError } from '../middleware/error-handler';
import multer from 'multer';
import path from 'path';
import crypto from 'crypto';

const router = Router();

// ──────────────── 文件上传 ────────────────

const storage = multer.diskStorage({
  destination: path.join(__dirname, '..', '..', 'uploads'),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase() || '.jpg';
    const name = crypto.randomBytes(12).toString('hex');
    cb(null, `${name}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 }, // 5MB
  fileFilter: (_req, file, cb) => {
    const allowed = ['.jpg', '.jpeg', '.png', '.gif', '.webp'];
    const ext = path.extname(file.originalname).toLowerCase();
    if (allowed.includes(ext)) {
      cb(null, true);
    } else {
      cb(new BadRequestError('INVALID_FILE', '仅支持 jpg/png/gif/webp 格式'));
    }
  },
});

/**
 * POST /api/admin/upload — 上传图片
 */
router.post(
  '/admin/upload',
  adminAuth,
  upload.single('file'),
  (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!req.file) {
        throw new BadRequestError('NO_FILE', '请选择要上传的图片');
      }
      const url = `/uploads/${req.file.filename}`;
      res.json({ data: { url, filename: req.file.filename, size: req.file.size } });
    } catch (err) {
      next(err);
    }
  }
);

// ──────────────── 菜品管理 ────────────────

/**
 * GET /api/admin/dishes — 管理员查看所有菜品（含已下架）
 */
router.get('/admin/dishes', adminAuth, async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const dishes = await prisma.dish.findMany({
      include: { category: { select: { id: true, name: true } } },
      orderBy: [{ categoryId: 'asc' }, { id: 'asc' }],
    });
    res.json({
      data: dishes.map((d) => ({
        id: d.id, name: d.name, price: d.price,
        image: d.image, imageUrl: d.imageUrl, aiImageCacheUrl: d.aiImageCacheUrl, aiImageQuery: (d as any).aiImageQuery || null,
        categoryId: d.categoryId, categoryName: d.category.name,
        stock: d.stock, isAvailable: d.isAvailable,
      })),
    });
  } catch (err) { next(err); }
});

/**
 * POST /api/admin/dishes — 新增菜品
 */
router.post('/admin/dishes', adminAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { name, price, categoryId, stock, imageUrl, aiImageCacheUrl, aiImageQuery } = req.body;
    if (!name || price == null || !categoryId) {
      throw new BadRequestError('MISSING_FIELDS', 'name/price/categoryId 必填');
    }
    const dish = await prisma.dish.create({
      data: { name, price: Number(price), categoryId: Number(categoryId), stock: Number(stock) || 0, image: '', imageUrl: imageUrl || '', aiImageCacheUrl: aiImageCacheUrl || null },
      include: { category: { select: { id: true, name: true } } },
    });
    // aiImageQuery 通过 raw SQL 写入，避免 Prisma schema mismatch
    if (aiImageQuery) {
      await prisma.$executeRawUnsafe('UPDATE Dish SET aiImageQuery = ? WHERE id = ?', aiImageQuery, dish.id);
    }
    res.json({
      data: { id: dish.id, name: dish.name, price: dish.price, imageUrl: dish.imageUrl, aiImageCacheUrl: dish.aiImageCacheUrl, aiImageQuery: aiImageQuery || null, categoryId: dish.categoryId, categoryName: dish.category.name, stock: dish.stock, isAvailable: dish.isAvailable },
    });
  } catch (err) { next(err); }
});

/**
 * PUT /api/admin/dishes/:id — 编辑菜品
 */
router.put('/admin/dishes/:id', adminAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) throw new NotFoundError('菜品');
    const { name, price, categoryId, stock, imageUrl, aiImageCacheUrl, aiImageQuery, isAvailable } = req.body;
    const data: any = {};
    if (name !== undefined) data.name = name;
    if (price !== undefined) data.price = Number(price);
    if (categoryId !== undefined) data.categoryId = Number(categoryId);
    if (stock !== undefined) data.stock = Number(stock);
    if (imageUrl !== undefined) data.imageUrl = imageUrl;
    if (aiImageCacheUrl !== undefined) data.aiImageCacheUrl = aiImageCacheUrl;
    if (isAvailable !== undefined) data.isAvailable = isAvailable;
    // aiImageQuery 不通过 Prisma data 更新，使用 raw SQL
    const dish = await prisma.dish.update({ where: { id }, data, include: { category: { select: { id: true, name: true } } } });
    if (aiImageQuery !== undefined) {
      await prisma.$executeRawUnsafe('UPDATE Dish SET aiImageQuery = ? WHERE id = ?', aiImageQuery, id);
    }
    res.json({
      data: { id: dish.id, name: dish.name, price: dish.price, imageUrl: dish.imageUrl, aiImageCacheUrl: dish.aiImageCacheUrl, aiImageQuery: aiImageQuery !== undefined ? aiImageQuery : ((dish as any).aiImageQuery || null), categoryId: dish.categoryId, categoryName: dish.category.name, stock: dish.stock, isAvailable: dish.isAvailable },
    });
  } catch (err) { next(err); }
});

// ──────────────── 认证 + 订单管理 ────────────────

// ===== 状态转换规则 =====
const ALLOWED_TRANSITIONS: Record<string, string[]> = {
  preparing: ['ready'],
  ready: ['picked'],
  picked: [], // 终态
};

/**
 * POST /api/admin/login — 管理员登录
 * Body: { password }
 */
router.post('/admin/login', (req: Request, res: Response, next: NextFunction) => {
  try {
    const { password } = req.body;

    if (!password || password !== config.adminPassword) {
      throw new UnauthorizedError('密码错误');
    }

    const token = generateAdminToken();

    res.json({
      data: {
        token,
        expiresIn: 86400, // 24 小时（秒）
      },
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/admin/orders — 管理员查看所有订单
 * Query: ?status=preparing&page=1&pageSize=20
 * Headers: X-Admin-Token
 */
router.get(
  '/admin/orders',
  adminAuth,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { status, page: pageStr, pageSize: pageSizeStr } = req.query;

      const page = Math.max(1, parseInt(pageStr as string, 10) || 1);
      const pageSize = Math.min(100, Math.max(1, parseInt(pageSizeStr as string, 10) || 20));
      const skip = (page - 1) * pageSize;

      const where: any = {};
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

      const formattedOrders = orders.map((order) => ({
        orderId: order.id,
        pickupNo: order.pickupNo,
        deviceId: order.deviceId,
        status: order.status,
        totalAmount: order.totalAmount,
        createdAt: order.createdAt instanceof Date ? order.createdAt.toISOString() : order.createdAt,
        updatedAt: order.updatedAt instanceof Date ? order.updatedAt.toISOString() : order.updatedAt,
        items: order.items.map((item) => ({
          dishId: item.dishId,
          dishName: item.dishName,
          price: item.price,
          quantity: item.quantity,
        })),
      }));

      res.json({
        data: formattedOrders,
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
  }
);

/**
 * PATCH /api/admin/orders/:id/status — 更新订单状态
 * Body: { status }
 * Headers: X-Admin-Token
 */
router.patch(
  '/admin/orders/:id/status',
  adminAuth,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const orderId = parseInt(req.params.id, 10);
      if (isNaN(orderId)) {
        throw new NotFoundError('订单');
      }

      const { status: targetStatus } = req.body;

      // 校验目标状态有效性
      if (!targetStatus || !['preparing', 'ready', 'picked'].includes(targetStatus)) {
        throw new BadRequestError(
          'INVALID_STATUS',
          '无效的状态值，只能是 preparing / ready / picked'
        );
      }

      // 查询当前订单
      const order = await prisma.order.findUnique({
        where: { id: orderId },
        select: { id: true, pickupNo: true, status: true },
      });

      if (!order) {
        throw new NotFoundError('订单');
      }

      const currentStatus = order.status;

      // 校验状态转换合法性
      if (currentStatus === targetStatus) {
        throw new BadRequestError(
          'SAME_STATUS',
          `订单已是 ${currentStatus} 状态，无需重复操作`
        );
      }

      const allowed = ALLOWED_TRANSITIONS[currentStatus];
      if (!allowed || !allowed.includes(targetStatus)) {
        throw new BadRequestError(
          'INVALID_TRANSITION',
          `不允许将订单状态从 ${currentStatus} 直接转换为 ${targetStatus}`
        );
      }

      // 执行更新
      const updatedOrder = await prisma.order.update({
        where: { id: orderId },
        data: { status: targetStatus },
      });

      res.json({
        data: {
          orderId: updatedOrder.id,
          pickupNo: updatedOrder.pickupNo,
          status: updatedOrder.status,
          previousStatus: currentStatus,
          updatedAt: updatedOrder.updatedAt instanceof Date
            ? updatedOrder.updatedAt.toISOString()
            : updatedOrder.updatedAt,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

// ──────────────── 图片搜索（Unsplash 代理，仅食物类） ────────────────

/**
 * GET /api/admin/image-search?query=xxx&page=1&perPage=6
 *
 * 用途：仅作"无图补全"，管理员在上传/修改菜品图片时手动触发。
 * 不得作为默认图片来源，不得在已有 imageUrl 时自动触发。
 *
 * 双模式：
 * 1. 有 UNSPLASH_ACCESS_KEY → 官方 API（精准搜索 + food 语义约束 + 非食物过滤）
 * 2. 无 Key → 关键词匹配预精选 Unsplash 图库（全食物类，无需认证）
 *
 * 安全约束：
 * - 搜索词来源：dish.aiImageQuery（管理员设置的标准语义搜索词）
 * - 旧数据 fallback：${dish.name} Chinese food top view
 * - translateQuery 仅作参考保留，不再在 image-search 中使用
 * - content_filter=high 防止 NSFW 内容
 * - 白名单正向验证：命中任一食物关键词即通过
 */

// 中→英 食物关键词映射（精确匹配 — 含菜系+品类+属性）
const FOOD_KEYWORDS: Record<string, string> = {
  // ── 12 道种子菜品 ──
  '牛肉面':     'Chinese beef noodle soup food dish top view',
  '蛋炒饭':     'Chinese egg fried rice food dish top view',
  '扬州炒饭':   'Chinese yangzhou fried rice food dish close up',
  '手工水饺':   'Chinese handmade dumpling food plated top view',
  '宫保鸡丁':   'Sichuan kung pao chicken peanuts spicy dish food',
  '鱼香肉丝':   'Sichuan yu xiang shredded pork dish food close up',
  '回锅肉':     'Sichuan twice cooked pork belly food dish',
  '清炒时蔬':   'Chinese stir fried vegetables food dish top view',
  '冰可乐':     'cola ice drink beverage food',
  '柠檬水':     'lemonade fresh drink beverage food',
  '芒果布丁':   'mango pudding dessert bowl fresh food',
  '抹茶蛋糕':   'matcha cake dessert plated food top view',

  // ── 热门中餐 ──
  '红烧排骨':   'Chinese braised spare ribs dish food top view',
  '小炒肉':     'Chinese stir fried pork spicy dish food',
  '糖醋里脊':   'Cantonese sweet sour pork tenderloin dish food',
  '麻婆豆腐':   'Sichuan mapo tofu spicy dish food close up',
  '番茄炒蛋':   'Chinese tomato scrambled eggs dish food top view',
  '炒面':       'Chinese chow mein noodles food dish top view',
  '盖饭':       'Chinese rice bowl dish food top view',
  '盖浇饭':     'Chinese rice bowl dish food top view',
  '炒饭':       'Chinese fried rice food dish top view',
  '水饺':       'Chinese dumpling food plated top view',

  // ── 单字匹配 ──
  '面':         'Chinese noodle soup food dish top view',
  '饭':         'Chinese rice dish food top view',
  '鸡':         'Chinese chicken dish food top view',
  '肉':         'Chinese pork meat dish food top view',
  '菜':         'Chinese vegetable dish food top view',
  '汤':         'Chinese soup food bowl top view',
  '鱼':         'Chinese fish dish food plated',
  '虾':         'Chinese shrimp dish food plated',
  '豆腐':       'Chinese tofu dish food top view',
  '排骨':       'Chinese spare ribs dish food top view',
  '牛':         'Chinese beef dish food top view',
  '猪':         'Chinese pork dish food top view',

  // ── 饮品 ──
  '可乐':       'cola ice drink beverage food',
  '茶':         'tea drink beverage food',
  '果汁':       'fruit juice drink beverage food',
  '饮品':       'drink beverage liquid food',

  // ── 甜品 ──
  '蛋糕':       'cake dessert plated food',
  '布丁':       'pudding dessert bowl food',
  '甜品':       'dessert plated food',

  // ── 其他 ──
  '火锅':       'Chinese hot pot food dish top view',
  '烧烤':       'Chinese barbecue grilled food dish',
  '沙拉':       'salad bowl fresh food top view',
  '汉堡':       'burger food dish',
  '披萨':       'pizza food dish top view',
  '寿司':       'sushi Japanese food dish plated',
};

// 预精选 Unsplash 食物图片库（按类别，无需 API key 即可直链）
const FOOD_PHOTO_BANK: Record<string, string[]> = {
  noodle: [
    'photo-1569718212165-3a8278d5f624',
    'photo-1555126634-323283e090fa',
    'photo-1585032226651-759b368d7246',
    'photo-1612927601601-6638b61ac6b9',
    'photo-1582878826629-29b7ad1cdc43',
    'photo-1591814468924-caf88d1232e1',
  ],
  rice: [
    'photo-1512058564366-18510be2db19',
    'photo-1603133872878-684f208fb84b',
    'photo-1569058242253-92a5b8e08a6a',
    'photo-1546069901-ba9599a7e63c',
    'photo-1476224203421-9ac39bcb3327',
    'photo-1604909052229-0c7b2a27ee28',
  ],
  dumpling: [
    'photo-1496116218417-1a781b1c416c',
    'photo-1541696490-8744a5dc0228',
    'photo-1626804475297-01508d5bbe20',
    'photo-1583396060233-3d13db15123b',
    'photo-1505253758473-96b7015fcd40',
    'photo-1633979846000-88dabc864079',
  ],
  chicken: [
    'photo-1604909052743-94e838986d24',
    'photo-1569058242253-92a5b8e08a6a',
    'photo-1626082927389-6cd097cdc6ec',
    'photo-1598515214211-89d3c73ae83b',
    'photo-1602670945915-7c2e1e9f3bab',
    'photo-1501204756927-8a05eeb525e3',
  ],
  pork: [
    'photo-1544025162-d76694265947',
    'photo-1432139555190-58524dae6a55',
    'photo-1540189549336-e6e99c3679fe',
    'photo-1603073163308-9654c3fb70b5',
    'photo-1615937722923-67f6deaf2cc9',
    'photo-1617692855027-33b14f061079',
  ],
  vegetable: [
    'photo-1540420773420-3366772f4999',
    'photo-1512621776951-a57141f2eefd',
    'photo-1498837167922-ddd27525d352',
    'photo-1543364195-bfe6a2dd8e39',
    'photo-1557844352-761f8e0a0b2e',
    'photo-1598170845058-32b9d6a5da37',
  ],
  drink: [
    'photo-1544145945-c90464740c7b',
    'photo-1551024709-8f23befc6be2',
    'photo-1505253758473-96b7015fcd40',
    'photo-1540189549336-e6e99c3679fe',
    'photo-1497534446932-c925b4583140',
    'photo-1523371680603-2c25bd5956cd',
  ],
  dessert: [
    'photo-1563805042-7684c019e1cb',
    'photo-1488477181946-6428a0291777',
    'photo-1509365465985-25d11c17e812',
    'photo-1551024506-0bccd828d307',
    'photo-1578985545062-69928b1d9587',
    'photo-1464349093731-7e50ea83ab1e',
  ],
  seafood: [
    'photo-1615141982883-c7ad0e69fd62',
    'photo-1559737558-2f5a35f4523b',
    'photo-1534604973900-c43ab4c2e0ab',
    'photo-1565557623262-b51c2513a641',
    'photo-1504674900247-0877df9cc836',
    'photo-1551218372-a3f713efd56b',
  ],
  soup: [
    'photo-1547592166-23ac45744acd',
    'photo-1605532564463-db5e8e3dce1e',
    'photo-1478749485505-2a903a729c63',
    'photo-1565557623262-b51c2513a641',
    'photo-1578020190125-4c7e7ad15d9b',
    'photo-1613844235953-70b2cbdec4bd',
  ],
  breakfast: [
    'photo-1533089861712-ebcc5c2857e0',
    'photo-1567620905732-2d1ec7ab7445',
    'photo-1550547660-d9450f859349',
    'photo-1484723091739-30a097e1078e',
    'photo-1504754524776-8f1d2c0f8c5e',
    'photo-1525351484163-7529414344d8',
  ],
};

const W = 400;
const H = 400;

function unsplashUrl(photoId: string): { thumb: string; regular: string } {
  const base = `https://images.unsplash.com/${photoId}`;
  return {
    thumb: `${base}?w=${W}&h=${H}&fit=crop&auto=format`,
    regular: `${base}?w=${W}&h=${H}&fit=crop&auto=format`,
  };
}

function matchCategories(keyword: string): string[] {
  const cats = new Set<string>();
  const lower = keyword.toLowerCase();
  if (/noodle|面|粉/.test(lower)) cats.add('noodle');
  if (/rice|饭|米|粥/.test(lower)) cats.add('rice');
  if (/dumpling|饺|包|馄饨/.test(lower)) cats.add('dumpling');
  if (/chicken|鸡/.test(lower)) cats.add('chicken');
  if (/pork|肉|猪|排|rib/.test(lower)) cats.add('pork');
  if (/vegetable|蔬菜|菜|蔬/.test(lower)) cats.add('vegetable');
  if (/drink|饮|可乐|茶|汁|水|酒|奶/.test(lower)) cats.add('drink');
  if (/dessert|甜|蛋糕|布丁|冰淇淋|冰激凌/.test(lower)) cats.add('dessert');
  if (/seafood|鱼|虾|蟹|海鲜/.test(lower)) cats.add('seafood');
  if (/soup|汤/.test(lower)) cats.add('soup');
  if (/breakfast|早餐|早/.test(lower)) cats.add('breakfast');
  // 无匹配 → 通用食物混合
  if (cats.size === 0) {
    cats.add('rice');
    cats.add('chicken');
    cats.add('vegetable');
    cats.add('noodle');
  }
  return [...cats];
}

// ──────── 食物正向关键词白名单 ────────
// 仅作辅助过滤，描述命中任一词 → 判定为食物图片
const FOOD_WHITELIST = [
  'food', 'dish', 'meal',
  'cuisine', 'cooked', 'cook', 'plate', 'bowl',
  'restaurant', 'kitchen', 'dining', 'dinner', 'lunch', 'breakfast',
  'recipe', 'chef', 'homemade', 'gourmet', 'delicious', 'tasty',
  'noodle', 'rice', 'soup', 'chicken', 'pork', 'beef', 'meat',
  'vegetable', 'salad', 'fruit', 'dessert', 'drink', 'beverage',
  'dumpling', 'seafood', 'fish', 'shrimp', 'tofu', 'egg',
  'steaming', 'serving', 'eat', 'eating',
];

function isFoodImage(description: string, altDescription: string): boolean {
  const text = `${description} ${altDescription}`.toLowerCase();
  for (const word of FOOD_WHITELIST) {
    if (text.includes(word)) return true;
  }
  console.log(`[image-search] 🚫 丢弃: 未命中食物白名单 → ${(description || altDescription).slice(0, 60)}`);
  return false;
}

function translateQuery(zh: string): string {
  // 精简模板：${dishName} + 菜系 + 品类 + 食物属性
  // 例：蛋炒饭 → Chinese egg fried rice food dish top view

  if (FOOD_KEYWORDS[zh]) return FOOD_KEYWORDS[zh];

  let result = zh;
  const keys = Object.keys(FOOD_KEYWORDS).sort((a, b) => b.length - a.length);
  for (const key of keys) {
    if (result.includes(key)) {
      result = result.replace(key, FOOD_KEYWORDS[key]);
    }
  }

  // 已命中部分翻译 → 追加食物属性后缀
  if (result !== zh) {
    return result.includes('food') ? result : `${result} food dish`;
  }

  // 完全未匹配 → 包裹为中华美食查询
  return `Chinese ${zh} food dish top view`;
}

router.get('/admin/image-search', adminAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const query = String(req.query.query || '').trim();
    if (!query) {
      res.status(400).json({ error: 'MISSING_QUERY', message: '请输入搜索关键词' });
      return;
    }

    const perPage = Math.min(12, Math.max(1, parseInt(String(req.query.perPage || '6'), 10) || 6));

    // ── 缓存命中检查（按 dishId） ──
    const dishId = parseInt(String(req.query.dishId || ''), 10);
    let searchKeyword = query; // 默认：直接使用 query 参数（已由前端传入 aiImageQuery）

    if (!isNaN(dishId) && dishId > 0) {
      const dish = await prisma.dish.findUnique({
        where: { id: dishId },
        select: { name: true, aiImageCacheUrl: true },
      });
      if (!dish) {
        res.status(404).json({ error: 'DISH_NOT_FOUND', message: '菜品不存在' });
        return;
      }

      // 🔒 缓存锁：已有 aiImageCacheUrl → 直接返回
      if (dish.aiImageCacheUrl) {
        console.log(`[image-search] 💾 缓存命中 dish#${dishId} → ${dish.aiImageCacheUrl.slice(0, 50)}…`);
        res.json({
          data: {
            cached: true,
            results: [{
              id: 'cached',
              thumb: dish.aiImageCacheUrl,
              regular: dish.aiImageCacheUrl,
              author: '',
              authorUrl: '',
              description: `cached:${query}`,
              source: 'cache' as const,
            }],
            total: 1, page: 1, perPage: 1,
          },
        });
        return;
      }

      // 搜索词：安全读取 aiImageQuery（未入 select 以避免 schema mismatch）
      const aiQuery = await prisma.$queryRawUnsafe<Array<{ aiImageQuery: string | null }>>(
        'SELECT aiImageQuery FROM Dish WHERE id = ?', dishId
      ).then(r => r[0]?.aiImageQuery || null);
      searchKeyword = aiQuery || `${dish.name} Chinese food top view`;
    }

    // ── 缓存命中检查（按菜名兜底） ──
    if (isNaN(dishId) || dishId <= 0) {
      const cachedByName = await prisma.dish.findFirst({
        where: { name: query, aiImageCacheUrl: { not: null } },
        select: { aiImageCacheUrl: true, name: true },
      });
      if (cachedByName?.aiImageCacheUrl) {
        console.log(`[image-search] 💾 菜名缓存命中 "${query}" → ${cachedByName.aiImageCacheUrl.slice(0, 50)}…`);
        res.json({
          data: {
            cached: true,
            results: [{
              id: 'cached-name',
              thumb: cachedByName.aiImageCacheUrl,
              regular: cachedByName.aiImageCacheUrl,
              author: '',
              authorUrl: '',
              description: `cached:${query}`,
              source: 'cache' as const,
            }],
            total: 1, page: 1, perPage: 1,
          },
        });
        return;
      }
      // 无 dishId 时 searchKeyword 保持为 query（已由前端传入 aiImageQuery）
    }

    // ── 模式 1：有 Key → 走 Unsplash 官方 API ──
    if (config.unsplashAccessKey) {
      const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
      const url = `https://api.unsplash.com/search/photos?query=${encodeURIComponent(searchKeyword)}&page=${page}&per_page=${perPage * 2}&orientation=squarish&content_filter=high`;

      const response = await fetch(url, {
        headers: { Authorization: `Client-ID ${config.unsplashAccessKey}` },
      });

      if (!response.ok) {
        console.error('[image-search] Unsplash error:', response.status, await response.text());
        res.status(502).json({ error: 'SEARCH_FAILED', message: '图片搜索服务暂时不可用，请稍后重试或使用本地上传' });
        return;
      }

      const data: any = await response.json();

      const results = (data.results ?? [])
        .filter((photo: any) =>
          isFoodImage(photo.description || '', photo.alt_description || '')
        )
        .slice(0, perPage)
        .map((photo: any) => ({
          id: photo.id,
          thumb: photo.urls?.thumb || photo.urls?.small,
          regular: photo.urls?.regular || photo.urls?.small,
          author: photo.user?.name || '',
          authorUrl: photo.user?.links?.html || '',
          description: photo.description || photo.alt_description || '',
          source: 'unsplash_api' as const,
        }));

      // ── 写缓存：将首个结果持久化到 dish.aiImageCacheUrl ──
      if (!isNaN(dishId) && dishId > 0 && results.length > 0) {
        const cacheUrl = results[0].regular;
        await prisma.dish.update({ where: { id: dishId }, data: { aiImageCacheUrl: cacheUrl } });
        console.log(`[image-search] 💾 写缓存 dish#${dishId} ← ${cacheUrl.slice(0, 50)}…`);
      }

      res.json({ data: { results, total: data.total ?? 0, page, perPage } });
      return;
    }

    // ── 模式 2：无 Key → 关键词匹配预精选图库（无需认证） ──
    const keyword = searchKeyword;
    const categories = matchCategories(keyword);
    const seen = new Set<string>();
    const results: Array<{ id: string; thumb: string; regular: string; author: string; authorUrl: string; description: string }> = [];

    for (const cat of categories) {
      const photos = FOOD_PHOTO_BANK[cat] || [];
      for (const photoId of photos) {
        if (results.length >= perPage) break;
        if (seen.has(photoId)) continue;
        seen.add(photoId);
        const urls = unsplashUrl(photoId);
        results.push({
          id: photoId,
          thumb: urls.thumb,
          regular: urls.regular,
          author: 'Unsplash',
          authorUrl: '',
          description: keyword,
        });
      }
      if (results.length >= perPage) break;
    }

    // ── 写缓存（无 Key 模式） ──
    if (!isNaN(dishId) && dishId > 0 && results.length > 0) {
      const cacheUrl = results[0].regular;
      await prisma.dish.update({ where: { id: dishId }, data: { aiImageCacheUrl: cacheUrl } });
      console.log(`[image-search] 💾 写缓存 dish#${dishId} ← ${cacheUrl.slice(0, 50)}…`);
    }

    res.json({ data: { results, total: results.length, page: 1, perPage } });
  } catch (err) {
    next(err);
  }
});

export default router;
