import { Router } from "express";
import { z } from "zod";
import { requireAuth, requireCsrf, verifyAndConsumeSensitiveToken } from "../../middleware/auth.js";
import { AppError } from "../../utils/errors.js";
import { evaluateAndPersistRiskAlert } from "../risk/risk.service.js";
import { enqueueNotificationJob } from "../notifications/notifications.service.js";
import { executeTransfer } from "./transfers.service.js";

const createTransferSchema = z
  .object({
    beneficiaryId: z.string().uuid().optional(),
    recipientWalletCode: z.string().trim().min(4).max(40).optional(),
    amountPaise: z.union([z.string().trim().min(1).max(20), z.number().int().positive()]),
    description: z.string().trim().max(240).optional(),
    idempotencyKey: z.string().trim().min(1).max(128),
    confirmed: z.boolean().optional(),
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

      const rawReauthToken = req.header("x-reauth-token");
      if (req.user!.mfaEnabled || rawReauthToken) {
        if (!rawReauthToken) {
          throw new AppError(
            403,
            "REAUTH_REQUIRED",
            "Reauthentication or simulated MFA verification is required before confirming this transfer"
          );
        }
        const ok = await verifyAndConsumeSensitiveToken({
          userId: req.user!.userId,
          rawToken: rawReauthToken,
          allowedPurposes: ["sensitive_action", "transaction_confirm"],
        });
        if (!ok) {
          throw new AppError(403, "REAUTH_INVALID", "Invalid, expired, or already used confirmation token");
        }
      }
      const result = await executeTransfer({
        userId: req.user!.userId,
        beneficiaryId: parsed.beneficiaryId,
        recipientWalletCode: parsed.recipientWalletCode,
        amountPaise: parsed.amountPaise,
        description: parsed.description,
        idempotencyKey: parsed.idempotencyKey,
        requestId: req.requestId,
      });

      if (!result.idempotentReplay) {
        // Non-blocking decision-support risk evaluation & post-commit notification
        await evaluateAndPersistRiskAlert({
          transactionId: result.transaction.id,
          userId: req.user!.userId,
          amountPaise: result.transaction.amountPaise,
          requestId: req.requestId,
        }).catch(() => undefined);

        void enqueueNotificationJob({
          channel: "email",
          recipient: req.user!.email,
          eventType: "TRANSFER_COMPLETED",
          entityId: result.transaction.id,
          idempotencyKey: `notif-xfer-${result.transaction.id}`,
          subject: `FinCore Transfer Sent (${result.transaction.reference})`,
          message: `Your simulated INR transfer ${result.transaction.reference} for ${result.transaction.amountPaise} paise succeeded cleanly.`,
        });
      }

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
