import { Router } from "express";
import { z } from "zod";
import { requireAuth, requireCsrf } from "../../middleware/auth.js";
import { executeTransfer } from "./transfers.service.js";

const createTransferSchema = z
  .object({
    beneficiaryId: z.string().uuid().optional(),
    recipientWalletCode: z.string().trim().min(4).max(40).optional(),
    amountPaise: z.union([z.string().trim().min(1).max(20), z.number().int().positive()]),
    description: z.string().trim().max(240).optional(),
    idempotencyKey: z.string().trim().min(1).max(128),
  })
  .strict()
  .refine((data) => Boolean(data.beneficiaryId || data.recipientWalletCode), {
    message: "Either beneficiaryId or recipientWalletCode is required",
  });

export function createTransfersRouter(): Router {
  const router = Router();
  router.use(requireAuth, requireCsrf);

  router.post("/", async (req, res, next) => {
    try {
      const parsed = createTransferSchema.parse(req.body);
      const result = await executeTransfer({
        userId: req.user!.userId,
        beneficiaryId: parsed.beneficiaryId,
        recipientWalletCode: parsed.recipientWalletCode,
        amountPaise: parsed.amountPaise,
        description: parsed.description,
        idempotencyKey: parsed.idempotencyKey,
        requestId: req.requestId,
      });

      res.status(result.idempotentReplay ? 200 : 201).json({
        simulatedPlatform: true,
        idempotentReplay: result.idempotentReplay,
        transaction: result.transaction,
      });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
