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

export function formatInrFromPaise(paiseInput: bigint | string): string {
  const raw = typeof paiseInput === "bigint" ? paiseInput : BigInt(paiseInput || "0");
  const isNegative = raw < 0n;
  const abs = isNegative ? -raw : raw;
  const rupees = abs / 100n;
  const paise = abs % 100n;
  const digits = rupees.toString();
  let grouped = digits;
  if (digits.length > 3) {
    const lastThree = digits.slice(-3);
    const rest = digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
    grouped = `${rest},${lastThree}`;
  }
  return `${isNegative ? "-" : ""}INR ${grouped}.${paise.toString().padStart(2, "0")}`;
}
