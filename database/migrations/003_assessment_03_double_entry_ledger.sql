-- Up Migration
ALTER TABLE fincore.accounts
  ADD COLUMN IF NOT EXISTS held_balance_paise BIGINT NOT NULL DEFAULT 0;

ALTER TABLE fincore.accounts
  ADD CONSTRAINT chk_accounts_held_non_negative
  CHECK (held_balance_paise >= 0);

ALTER TABLE fincore.accounts
  ADD CONSTRAINT chk_customer_wallet_available_non_negative
  CHECK (account_type <> 'customer_wallet' OR (balance_paise - held_balance_paise) >= 0);

CREATE TABLE fincore.holds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hold_reference TEXT NOT NULL UNIQUE,
  account_id UUID NOT NULL REFERENCES fincore.accounts(id) ON DELETE RESTRICT,
  wallet_id UUID NOT NULL REFERENCES fincore.wallets(id) ON DELETE RESTRICT,
  destination_wallet_id UUID REFERENCES fincore.wallets(id) ON DELETE RESTRICT,
  initiated_by_user_id UUID NOT NULL REFERENCES fincore.users(id) ON DELETE RESTRICT,
  amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
  currency CHAR(3) NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'captured', 'released', 'expired')),
  reason TEXT,
  expires_at TIMESTAMPTZ,
  capture_transaction_id UUID UNIQUE REFERENCES fincore.transactions(id) ON DELETE RESTRICT,
  idempotency_key TEXT,
  request_fingerprint TEXT,
  captured_at TIMESTAMPTZ,
  released_at TIMESTAMPTZ,
  expired_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_hold_not_self_destination
    CHECK (destination_wallet_id IS NULL OR destination_wallet_id <> wallet_id)
);

CREATE UNIQUE INDEX uq_holds_actor_idempotency
  ON fincore.holds (initiated_by_user_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX idx_holds_account_status ON fincore.holds (account_id, status);
CREATE INDEX idx_holds_wallet_created ON fincore.holds (wallet_id, created_at DESC);
CREATE INDEX idx_holds_active_expiry ON fincore.holds (expires_at)
  WHERE status = 'active' AND expires_at IS NOT NULL;

CREATE TABLE fincore.settlements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  settlement_reference TEXT NOT NULL UNIQUE,
  transaction_id UUID NOT NULL UNIQUE REFERENCES fincore.transactions(id) ON DELETE RESTRICT,
  source_account_id UUID NOT NULL REFERENCES fincore.accounts(id) ON DELETE RESTRICT,
  destination_account_id UUID NOT NULL REFERENCES fincore.accounts(id) ON DELETE RESTRICT,
  initiated_by_user_id UUID NOT NULL REFERENCES fincore.users(id) ON DELETE RESTRICT,
  amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
  currency CHAR(3) NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'processing', 'settled', 'failed', 'cancelled')),
  settlement_channel TEXT NOT NULL DEFAULT 'internal_simulated'
    CHECK (settlement_channel IN ('internal_simulated')),
  failure_reason TEXT,
  idempotency_key TEXT,
  request_fingerprint TEXT,
  settled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_settlement_distinct_accounts
    CHECK (source_account_id <> destination_account_id)
);

CREATE UNIQUE INDEX uq_settlements_actor_idempotency
  ON fincore.settlements (initiated_by_user_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX idx_settlements_status_created ON fincore.settlements (status, created_at DESC);

CREATE OR REPLACE FUNCTION fincore.prevent_audit_log_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs rows are immutable and cannot be updated or deleted';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_audit_logs_immutable
BEFORE UPDATE OR DELETE ON fincore.audit_logs
FOR EACH ROW EXECUTE FUNCTION fincore.prevent_audit_log_mutation();

-- Down Migration
DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON fincore.audit_logs;
DROP FUNCTION IF EXISTS fincore.prevent_audit_log_mutation();
DROP TABLE IF EXISTS fincore.settlements;
DROP TABLE IF EXISTS fincore.holds;
ALTER TABLE fincore.accounts DROP CONSTRAINT IF EXISTS chk_customer_wallet_available_non_negative;
ALTER TABLE fincore.accounts DROP CONSTRAINT IF EXISTS chk_accounts_held_non_negative;
ALTER TABLE fincore.accounts DROP COLUMN IF EXISTS held_balance_paise;
