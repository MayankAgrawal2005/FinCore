-- Up Migration
CREATE TABLE fincore.risk_alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  alert_reference TEXT NOT NULL UNIQUE,
  transaction_id UUID REFERENCES fincore.transactions(id) ON DELETE SET NULL,
  user_id UUID NOT NULL REFERENCES fincore.users(id) ON DELETE CASCADE,
  wallet_id UUID REFERENCES fincore.wallets(id) ON DELETE SET NULL,
  risk_score INTEGER NOT NULL CHECK (risk_score >= 0 AND risk_score <= 100),
  severity TEXT NOT NULL CHECK (severity IN ('low', 'medium', 'high')),
  flags JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'investigating', 'dismissed', 'escalated')),
  disclaimer TEXT NOT NULL,
  reviewed_by_user_id UUID REFERENCES fincore.users(id) ON DELETE SET NULL,
  resolution_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_risk_alerts_status_created ON fincore.risk_alerts (status, created_at DESC);
CREATE INDEX idx_risk_alerts_user_created ON fincore.risk_alerts (user_id, created_at DESC);

-- Down Migration
DROP TABLE IF EXISTS fincore.risk_alerts;
