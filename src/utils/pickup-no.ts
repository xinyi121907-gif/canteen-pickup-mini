import { PrismaClient } from '@prisma/client';

/**
 * 生成取餐号
 * 格式: YYYYMMDD-NNN（当日自增序号，001-999，每日重置）
 *
 * @param tx Prisma 客户端或事务实例
 * @returns 唯一取餐号
 */
export async function generatePickupNo(
  tx: PrismaClient | Omit<PrismaClient, '$connect' | '$disconnect' | '$on' | '$transaction' | '$use' | '$extends'>
): Promise<string> {
  const today = getDateString();

  // 查询今日已有的最大取餐号
  const lastOrder = await tx.order.findFirst({
    where: {
      pickupNo: { startsWith: today },
    },
    orderBy: {
      pickupNo: 'desc',
    },
    select: { pickupNo: true },
  });

  let seq = 1;
  if (lastOrder) {
    const lastSeq = parseInt(lastOrder.pickupNo.split('-')[1], 10);
    seq = lastSeq + 1;
  }

  if (seq > 999) {
    throw new Error('当日取餐号已用完（超过999单），请联系管理员');
  }

  return `${today}-${String(seq).padStart(3, '0')}`;
}

function getDateString(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}${m}${d}`;
}
