import crypto from 'crypto';
import { config } from '../config';

interface TokenPayload {
  role: 'admin';
  iat: number;
  exp: number;
  jti: string;
}

/**
 * 生成管理员 token
 * 格式: ADMIN_TOKEN_V1_<base64url-payload>.<hmac-sha256-signature>
 */
export function generateAdminToken(): string {
  const payload: TokenPayload = {
    role: 'admin',
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + 86400, // 24 小时
    jti: crypto.randomUUID(),
  };

  const payloadB64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto
    .createHmac('sha256', config.tokenSecret)
    .update(payloadB64)
    .digest('base64url');

  return `ADMIN_TOKEN_V1_${payloadB64}.${signature}`;
}

/**
 * 验证管理员 token
 * @returns 有效返回 payload，无效或过期返回 null
 */
export function verifyAdminToken(token: string): TokenPayload | null {
  if (!token || !token.startsWith('ADMIN_TOKEN_V1_')) {
    return null;
  }

  const body = token.slice('ADMIN_TOKEN_V1_'.length);
  const parts = body.split('.');
  if (parts.length !== 2) return null;

  const [payloadB64, signature] = parts;

  // 验证签名
  const expectedSig = crypto
    .createHmac('sha256', config.tokenSecret)
    .update(payloadB64)
    .digest('base64url');

  if (signature !== expectedSig) {
    return null;
  }

  // 解析 payload
  let payload: TokenPayload;
  try {
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString());
  } catch {
    return null;
  }

  // 检查过期
  if (payload.exp < Math.floor(Date.now() / 1000)) {
    return null;
  }

  return payload;
}
