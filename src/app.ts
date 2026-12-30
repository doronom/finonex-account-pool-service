import express, { type ErrorRequestHandler, type Express } from 'express';
import type { AccountTypes } from './config';
import { PoolError } from './errors';
import type { PoolService } from './poolService';
import { parseInventory, parseLeaseRequest } from './validation';

export function createApp(pool: PoolService, accountTypes: AccountTypes): Express {
  const app = express();
  app.use(express.json({ limit: '10mb' }));

  app.post('/leases', (req, res) => {
    res.status(201).json(pool.createLease(parseLeaseRequest(req.body, accountTypes)));
  });

  app.post('/leases/:id/renew', (req, res) => {
    res.json(pool.renewLease(req.params.id));
  });

  app.delete('/leases/:id', (req, res) => {
    pool.releaseLease(req.params.id);
    res.status(204).end();
  });

  app.put('/inventory', (req, res) => {
    const inventory = parseInventory(req.body, accountTypes);
    const replaced = pool.replaceInventory(inventory);
    res.json({ replacementId: inventory.replacementId, replaced });
  });

  app.get('/status', (_req, res) => {
    res.json(pool.getStatus());
  });

  app.use((req, res) => {
    res.status(404).json(errorBody('ROUTE_NOT_FOUND', `No route for ${req.method} ${req.path}`));
  });
  app.use(handleError);
  return app;
}

const handleError: ErrorRequestHandler = (error, _req, res, _next) => {
  if (error instanceof PoolError) {
    res.status(error.status).json(errorBody(error.code, error.message));
  } else if (error.status >= 400 && error.status < 500) {
    res.status(error.status).json(errorBody('INVALID_REQUEST', error.message));
  } else {
    console.error(error);
    res.status(500).json(errorBody('INTERNAL_ERROR', 'Unexpected error, see the service log'));
  }
};

function errorBody(code: string, message: string) {
  return { error: { code, message } };
}
