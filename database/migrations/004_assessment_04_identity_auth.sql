-- Up Migration
ALTER TABLE fincore.users
  ADD COLUMN IF NOT EXISTS mfa_enabled BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE fincore.refresh_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES fincore.users(id) ON DELETE CASCADE,
  family_id UUID NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  user_agent TEXT,
  ip_address TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  replaced_by_session_id UUID REFERENCES fincore.refresh_sessions(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_refresh_sessions_user ON fincore.refresh_sessions (user_id, created_at DESC);
CREATE INDEX idx_refresh_sessions_family ON fincore.refresh_sessions (family_id);

CREATE TABLE fincore.mfa_challenges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES fincore.users(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK (purpose IN ('mfa_login', 'sensitive_action', 'transaction_confirm')),
  code_hash TEXT NOT NULL,
  action_token_hash TEXT UNIQUE,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts INTEGER NOT NULL DEFAULT 5 CHECK (max_attempts > 0),
  expires_at TIMESTAMPTZ NOT NULL,
  verified_at TIMESTAMPTZ,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_mfa_challenges_user_created ON fincore.mfa_challenges (user_id, created_at DESC);

-- Down Migration
DROP TABLE IF EXISTS fincore.mfa_challenges;
DROP TABLE IF EXISTS fincore.refresh_sessions;
ALTER TABLE fincore.users DROP COLUMN IF EXISTS mfa_enabled;
