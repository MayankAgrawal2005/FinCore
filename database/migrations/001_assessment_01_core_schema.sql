-- Up Migration
CREATE SCHEMA IF NOT EXISTS fincore;

CREATE TABLE fincore.users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'customer'
    CHECK (role IN ('customer', 'support_agent', 'operations_analyst', 'finance_admin', 'platform_admin')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE fincore.customer_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES fincore.users(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  phone TEXT,
  kyc_status TEXT NOT NULL DEFAULT 'simulated_verified'
    CHECK (kyc_status IN ('pending', 'simulated_verified')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE fincore.accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT UNIQUE,
  account_type TEXT NOT NULL
    CHECK (account_type IN ('customer_wallet', 'system_funding', 'system_clearing')),
  normal_balance TEXT NOT NULL CHECK (normal_balance IN ('debit', 'credit')),
  currency CHAR(3) NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
  balance_paise BIGINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_customer_wallet_non_negative
    CHECK (account_type <> 'customer_wallet' OR balance_paise >= 0)
);

CREATE TABLE fincore.wallets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES fincore.users(id) ON DELETE CASCADE,
  account_id UUID NOT NULL UNIQUE REFERENCES fincore.accounts(id) ON DELETE RESTRICT,
  wallet_code TEXT NOT NULL UNIQUE,
  currency CHAR(3) NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'frozen', 'closed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_wallets_wallet_code ON fincore.wallets (wallet_code);

CREATE TABLE fincore.beneficiaries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id UUID NOT NULL REFERENCES fincore.users(id) ON DELETE CASCADE,
  recipient_wallet_id UUID NOT NULL REFERENCES fincore.wallets(id) ON DELETE RESTRICT,
  nickname TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (owner_user_id, recipient_wallet_id)
);

CREATE INDEX idx_beneficiaries_owner ON fincore.beneficiaries (owner_user_id, created_at DESC);

CREATE TABLE fincore.transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reference TEXT NOT NULL UNIQUE,
  transaction_type TEXT NOT NULL CHECK (transaction_type IN ('funding', 'transfer')),
  status TEXT NOT NULL CHECK (status IN ('pending', 'completed', 'failed')),
  initiated_by_user_id UUID NOT NULL REFERENCES fincore.users(id) ON DELETE RESTRICT,
  source_wallet_id UUID REFERENCES fincore.wallets(id) ON DELETE RESTRICT,
  destination_wallet_id UUID NOT NULL REFERENCES fincore.wallets(id) ON DELETE RESTRICT,
  amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
  currency CHAR(3) NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
  description TEXT,
  failure_reason TEXT,
  idempotency_key TEXT,
  request_fingerprint TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_no_self_transfer
    CHECK (source_wallet_id IS NULL OR source_wallet_id <> destination_wallet_id)
);

CREATE UNIQUE INDEX uq_transactions_actor_idempotency
  ON fincore.transactions (initiated_by_user_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX idx_transactions_source_wallet ON fincore.transactions (source_wallet_id, created_at DESC);
CREATE INDEX idx_transactions_dest_wallet ON fincore.transactions (destination_wallet_id, created_at DESC);
CREATE INDEX idx_transactions_status_created ON fincore.transactions (status, created_at DESC);

CREATE TABLE fincore.ledger_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_id UUID NOT NULL REFERENCES fincore.transactions(id) ON DELETE RESTRICT,
  account_id UUID NOT NULL REFERENCES fincore.accounts(id) ON DELETE RESTRICT,
  entry_type TEXT NOT NULL CHECK (entry_type IN ('debit', 'credit')),
  amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
  currency CHAR(3) NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_ledger_entries_tx ON fincore.ledger_entries (transaction_id);
CREATE INDEX idx_ledger_entries_account ON fincore.ledger_entries (account_id, created_at DESC);

CREATE OR REPLACE FUNCTION fincore.prevent_ledger_entry_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'ledger_entries rows are immutable and cannot be updated or deleted';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_ledger_entries_immutable
BEFORE UPDATE OR DELETE ON fincore.ledger_entries
FOR EACH ROW EXECUTE FUNCTION fincore.prevent_ledger_entry_mutation();

CREATE OR REPLACE FUNCTION fincore.verify_balanced_transaction_ledger()
RETURNS TRIGGER AS $$
DECLARE
  debit_total BIGINT;
  credit_total BIGINT;
  entry_count INTEGER;
BEGIN
  SELECT
    COALESCE(SUM(CASE WHEN entry_type = 'debit' THEN amount_paise ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN entry_type = 'credit' THEN amount_paise ELSE 0 END), 0),
    COUNT(*)
  INTO debit_total, credit_total, entry_count
  FROM fincore.ledger_entries
  WHERE transaction_id = NEW.transaction_id;

  IF entry_count < 2 OR debit_total <> credit_total THEN
    RAISE EXCEPTION 'Unbalanced ledger posting for transaction % (debits=%, credits=%, entries=%)',
      NEW.transaction_id, debit_total, credit_total, entry_count;
  END IF;

  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER trg_ledger_entries_balanced
AFTER INSERT ON fincore.ledger_entries
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION fincore.verify_balanced_transaction_ledger();

CREATE TABLE fincore.disputes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  dispute_reference TEXT NOT NULL UNIQUE,
  transaction_id UUID NOT NULL REFERENCES fincore.transactions(id) ON DELETE RESTRICT,
  raised_by_user_id UUID NOT NULL REFERENCES fincore.users(id) ON DELETE RESTRICT,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'in_review', 'resolved', 'rejected')),
  resolution_note TEXT,
  reviewed_by_user_id UUID REFERENCES fincore.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (transaction_id, raised_by_user_id)
);

CREATE INDEX idx_disputes_status_created ON fincore.disputes (status, created_at DESC);
CREATE INDEX idx_disputes_user_created ON fincore.disputes (raised_by_user_id, created_at DESC);

CREATE TABLE fincore.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id UUID REFERENCES fincore.users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id UUID,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  request_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_audit_logs_entity ON fincore.audit_logs (entity_type, entity_id, created_at DESC);

-- Down Migration
DROP TABLE IF EXISTS fincore.audit_logs;
DROP TABLE IF EXISTS fincore.disputes;
DROP TRIGGER IF EXISTS trg_ledger_entries_balanced ON fincore.ledger_entries;
DROP FUNCTION IF EXISTS fincore.verify_balanced_transaction_ledger();
DROP TRIGGER IF EXISTS trg_ledger_entries_immutable ON fincore.ledger_entries;
DROP FUNCTION IF EXISTS fincore.prevent_ledger_entry_mutation();
DROP TABLE IF EXISTS fincore.ledger_entries;
DROP TABLE IF EXISTS fincore.transactions;
DROP TABLE IF EXISTS fincore.beneficiaries;
DROP TABLE IF EXISTS fincore.wallets;
DROP TABLE IF EXISTS fincore.accounts;
DROP TABLE IF EXISTS fincore.customer_profiles;
DROP TABLE IF EXISTS fincore.users;
