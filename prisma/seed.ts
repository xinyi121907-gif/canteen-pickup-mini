import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

/**
 * 12 道菜种子数据 — 仅首次初始化使用
 *
 * 规则：
 * - 禁止 deleteMany / 清库
 * - 仅当数据库无数据时才插入（幂等）
 * - 手动执行：npm run seed
 */

const SEED_DISHES = [
  { name: '牛肉面',   price: 15, cat: '主食', stock: 30 },
  { name: '蛋炒饭',   price: 10, cat: '主食', stock: 35 },
  { name: '扬州炒饭', price: 14, cat: '主食', stock: 28 },
  { name: '手工水饺', price: 16, cat: '主食', stock: 25 },

  { name: '宫保鸡丁', price: 22, cat: '小炒', stock: 20 },
  { name: '鱼香肉丝', price: 18, cat: '小炒', stock: 25 },
  { name: '回锅肉',   price: 20, cat: '小炒', stock: 22 },
  { name: '清炒时蔬', price: 12, cat: '小炒', stock: 30 },

  { name: '冰可乐',   price: 3,  cat: '饮品', stock: 60 },
  { name: '柠檬水',   price: 5,  cat: '饮品', stock: 40 },

  { name: '芒果布丁', price: 8,  cat: '甜品', stock: 15 },
  { name: '抹茶蛋糕', price: 12, cat: '甜品', stock: 0  },
];

const CATEGORIES = ['主食', '小炒', '饮品', '甜品'];

async function main() {
  // 检查是否已有数据（幂等：已有数据则跳过）
  const count = await prisma.dish.count();
  if (count > 0) {
    console.log(`⏭️  数据库已有 ${count} 道菜品，跳过 seed\n   如需重置请运行: npm run db:reset`);
    return;
  }

  console.log('🌱 首次初始化 12 道菜...\n');

  // 创建分类
  const cm: Record<string, number> = {};
  for (let i = 0; i < CATEGORIES.length; i++) {
    const c = await prisma.category.create({
      data: { name: CATEGORIES[i], sortOrder: i + 1 },
    });
    cm[c.name] = c.id;
  }

  // 创建菜品
  for (const d of SEED_DISHES) {
    await prisma.dish.create({
      data: {
        name: d.name,
        price: d.price,
        categoryId: cm[d.cat],
        stock: d.stock,
        image: '',
        imageUrl: '',
      },
    });
  }

  console.log(`✅ ${SEED_DISHES.length} 菜品已初始化`);
  for (const n of CATEGORIES) {
    const cnt = SEED_DISHES.filter((d) => d.cat === n).length;
    const so = SEED_DISHES.filter((d) => d.cat === n && d.stock === 0).length;
    console.log(`  ${n}: ${cnt} 道` + (so ? ` (售罄 ${so})` : ''));
  }
  console.log(`  售罄: ${SEED_DISHES.filter((d) => d.stock === 0).map((d) => d.name).join('、') || '无'}\n`);
}

main()
  .catch((e) => {
    console.error('❌', e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
