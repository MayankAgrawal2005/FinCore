import { Router } from "express";
import { requireAuth, requireRoles } from "../../middleware/auth.js";
import { reconcileLedgerAccounts } from "./reconciliation.service.js";

export function createReconciliationRouter(): Router {
  const router = Router();
  router.use(requireAuth);

  router.get(
    "/",
    requireRoles("operations_analyst", "finance_admin", "platform_admin"),
    async (_req, res, next) => {
      try {
        const report = await reconcileLedgerAccounts();
        res.status(200).json(report);
      } catch (error) {
        next(error);
      }
    }
  );

  return router;
}
