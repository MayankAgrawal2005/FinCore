import { Router } from "express";
import { AppError } from "../../utils/errors.js";
import { processStripeWebhookEvent } from "./payments.service.js";

export function createStripeWebhookRouter(): Router {
  const router = Router();

  router.post("/stripe", async (req, res, next) => {
    try {
      if (!Buffer.isBuffer(req.body)) {
        throw new AppError(400, "RAW_BODY_REQUIRED", "Webhook signature verification requires raw request buffer");
      }

      const signatureHeader = req.header("stripe-signature");
      const result = await processStripeWebhookEvent({
        rawBody: req.body,
        signatureHeader,
        requestId: req.requestId,
      });

      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  });

  return router;
}
