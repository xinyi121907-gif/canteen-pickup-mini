import dotenv from 'dotenv';
import path from 'path';

// Load .env from project root (server/)
dotenv.config({ path: path.resolve(__dirname, '..', '.env') });

export const config = {
  port: parseInt(process.env.PORT || '3001', 10),
  nodeEnv: process.env.NODE_ENV || 'development',
  adminPassword: process.env.ADMIN_PASSWORD || 'admin123',
  tokenSecret: process.env.TOKEN_SECRET || 'canteen-pickup-mini-secret-key-2026',
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:5173',
  unsplashAccessKey: process.env.UNSPLASH_ACCESS_KEY || '',
} as const;
