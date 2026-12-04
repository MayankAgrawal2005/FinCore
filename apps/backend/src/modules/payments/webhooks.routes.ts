import { Router } from "express";
import { AppError } from "../../utils/errors.js";
import { processRazorpayWebhookEvent, processStripeWebhookEvent } from "./payments.service.js";

export function createStripeWebhookRouter(): Router {
  const router = Router();

  router.post("/razorpay", async (req, res, next) => {
    try {
      if (!Buffer.isBuffer(req.body)) {
        throw new AppError(400, "RAW_BODY_REQUIRED", "Webhook signature verification requires raw request buffer");
      }

      const result = await processRazorpayWebhookEvent({
        rawBody: req.body,
        signatureHeader: req.header("x-razorpay-signature"),
        eventIdHeader: req.header("x-razorpay-event-id"),
        requestId: req.requestId,
      });

      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  });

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
