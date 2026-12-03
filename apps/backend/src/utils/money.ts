import { AppError } from "./errors.js";

const MAX_PAISE = 9_000_000_000_000n; // INR 90,000,000,000.00 upper bound

export function parsePositivePaise(value: string | number): bigint {
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new AppError(400, "INVALID_AMOUNT", "Amount in paise must be a positive safe integer");
    }
    const big = BigInt(value);
    if (big > MAX_PAISE) {
      throw new AppError(400, "INVALID_AMOUNT", "Amount exceeds maximum simulated limit");
    }
    return big;
  }

  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new AppError(400, "INVALID_AMOUNT", "Amount in paise must be a positive integer string");
  }
  const parsed = BigInt(trimmed);
  if (parsed <= 0n) {
    throw new AppError(400, "INVALID_AMOUNT", "Amount must be greater than zero");
  }
  if (parsed > MAX_PAISE) {
    throw new AppError(400, "INVALID_AMOUNT", "Amount exceeds maximum simulated limit");
  }
  return parsed;
}
