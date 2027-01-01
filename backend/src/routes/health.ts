import { Router, type Request, type Response } from 'express';
import type { HealthResponse } from '../types/index.js';

export const healthRouter = Router();

healthRouter.get('/health', (_req: Request, res: Response<HealthResponse>) => {
  res.status(200).json({
    status: 'ok',
    storage: 'json',
    timestamp: new Date().toISOString(),
  });
});
