/**
 * Safe integer-paise to INR formatting without floating-point arithmetic.
 */
export function formatInrFromPaise(paiseInput: string | number | bigint): string {
  const raw = typeof paiseInput === "bigint" ? paiseInput : BigInt(String(paiseInput).trim() || "0");
  const isNegative = raw < BigInt(0);
  const abs = isNegative ? -raw : raw;
  const rupees = abs / BigInt(100);
  const paise = abs % BigInt(100);

  const rupeesGrouped = formatIndianInteger(rupees.toString());
  const paisePadded = paise.toString().padStart(2, "0");

  return `${isNegative ? "-" : ""}₹${rupeesGrouped}.${paisePadded}`;
}

function formatIndianInteger(digits: string): string {
  if (digits.length <= 3) {
    return digits;
  }
  const lastThree = digits.slice(-3);
  const rest = digits.slice(0, -3);
  const groupedRest = rest.replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return `${groupedRest},${lastThree}`;
}

/**
 * Parses a user-entered rupee string (e.g. "1250.50") into integer paise string.
 * Returns null if invalid or <= 0. Never uses binary floating-point multiplication.
 */
export function parseRupeesToPaise(input: string): string | null {
  const trimmed = input.trim();
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(trimmed);
  if (!match) {
    return null;
  }
  const rupeesPart = match[1];
  const paisePart = (match[2] ?? "").padEnd(2, "0");
  const combined = BigInt(rupeesPart) * BigInt(100) + BigInt(paisePart);
  if (combined <= BigInt(0)) {
    return null;
  }
  return combined.toString();
}

/**
 * Converts a fee percentage string (e.g. "1.5" -> "150", "0.5" -> "50") into integer basis points.
 * Rejects fractional basis points (>2 decimal places) or values outside 0%..50%.
 */
export function parsePercentageToBps(input: string): string | null {
  const trimmed = input.trim();
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(trimmed);
  if (!match) {
    return null;
  }
  const wholePct = BigInt(match[1]);
  const fracBps = BigInt((match[2] ?? "").padEnd(2, "0"));
  const bps = wholePct * BigInt(100) + fracBps;
  if (bps < BigInt(0) || bps > BigInt(5000)) {
    return null;
  }
  return bps.toString();
}
