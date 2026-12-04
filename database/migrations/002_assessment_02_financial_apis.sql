-- Up Migration
ALTER TABLE fincore.transactions
  DROP CONSTRAINT IF EXISTS transactions_transaction_type_check;

ALTER TABLE fincore.transactions
  ADD CONSTRAINT chk_transactions_type
  CHECK (transaction_type IN ('funding', 'transfer', 'refund', 'reversal'));

ALTER TABLE fincore.transactions
  ADD COLUMN IF NOT EXISTS related_transaction_id UUID REFERENCES fincore.transactions(id) ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS idx_transactions_related_tx
  ON fincore.transactions (related_transaction_id)
  WHERE related_transaction_id IS NOT NULL;

CREATE TABLE fincore.payment_intents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reference TEXT NOT NULL UNIQUE,
  customer_id UUID NOT NULL REFERENCES fincore.users(id) ON DELETE RESTRICT,
  wallet_id UUID NOT NULL REFERENCES fincore.wallets(id) ON DELETE RESTRICT,
  amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
  currency CHAR(3) NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'processing', 'succeeded', 'failed', 'cancelled')),
  provider TEXT NOT NULL DEFAULT 'stripe_sandbox_pending',
  provider_reference TEXT,
  idempotency_key TEXT,
  request_fingerprint TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX uq_payment_intents_customer_idempotency
  ON fincore.payment_intents (customer_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX idx_payment_intents_customer_created
  ON fincore.payment_intents (customer_id, created_at DESC);

CREATE TABLE fincore.refunds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  refund_reference TEXT NOT NULL UNIQUE,
  original_transaction_id UUID NOT NULL REFERENCES fincore.transactions(id) ON DELETE RESTRICT,
  refund_transaction_id UUID NOT NULL UNIQUE REFERENCES fincore.transactions(id) ON DELETE RESTRICT,
  initiated_by_user_id UUID NOT NULL REFERENCES fincore.users(id) ON DELETE RESTRICT,
  amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
  currency CHAR(3) NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'failed')),
  idempotency_key TEXT,
  request_fingerprint TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX uq_refunds_actor_idempotency
  ON fincore.refunds (initiated_by_user_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX idx_refunds_original_tx
  ON fincore.refunds (original_transaction_id, created_at DESC);

CREATE TABLE fincore.reversals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reversal_reference TEXT NOT NULL UNIQUE,
  original_transaction_id UUID NOT NULL UNIQUE REFERENCES fincore.transactions(id) ON DELETE RESTRICT,
  reversal_transaction_id UUID NOT NULL UNIQUE REFERENCES fincore.transactions(id) ON DELETE RESTRICT,
  initiated_by_user_id UUID NOT NULL REFERENCES fincore.users(id) ON DELETE RESTRICT,
  amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
  currency CHAR(3) NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'failed')),
  idempotency_key TEXT,
  request_fingerprint TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX uq_reversals_actor_idempotency
  ON fincore.reversals (initiated_by_user_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- Down Migration
DROP TABLE IF EXISTS fincore.reversals;
DROP TABLE IF EXISTS fincore.refunds;
DROP TABLE IF EXISTS fincore.payment_intents;
DROP INDEX IF EXISTS fincore.idx_transactions_related_tx;
ALTER TABLE fincore.transactions DROP COLUMN IF EXISTS related_transaction_id;
ALTER TABLE fincore.transactions DROP CONSTRAINT IF EXISTS chk_transactions_type;
ALTER TABLE fincore.transactions
  ADD CONSTRAINT transactions_transaction_type_check
  CHECK (transaction_type IN ('funding', 'transfer'));
