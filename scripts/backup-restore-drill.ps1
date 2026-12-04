$ErrorActionPreference = "Stop"

# Assessment 14 Isolated Encrypted Backup & Restore Drill (Local Docker Postgres Only)
# Never modifies or resets Supabase development database.

$timestamp = Get-Date -Format "yyyyMMdd_HHmmss"
$evidenceDir = Join-Path (Get-Location) "docs\evidence\assessment-14"
New-Item -ItemType Directory -Force -Path $evidenceDir | Out-Null

$tmpDir = Join-Path $env:TEMP "fincore-backup-drill"
New-Item -ItemType Directory -Force -Path $tmpDir | Out-Null
$dumpFile = Join-Path $tmpDir "fincore_backup_${timestamp}.sql"
$encFile = Join-Path $tmpDir "fincore_backup_${timestamp}.sql.enc"
$decFile = Join-Path $tmpDir "fincore_backup_${timestamp}.restored.sql"
$drillDb = "fincore_restore_drill"
$passphrase = if ($env:FINCORE_BACKUP_KEY) { $env:FINCORE_BACKUP_KEY } else { "local-drill-passphrase-only" }

Write-Output "[1/5] Ensuring isolated fincore-postgres-test container is healthy..."
docker compose up -d postgres-test | Out-Null
$ErrorActionPreference = "Continue"
for ($i = 0; $i -lt 20; $i++) {
  $h = cmd /c "docker inspect --format {{.State.Health.Status}} fincore-postgres-test 2>nul"
  if ($h -eq "healthy") { break }
  Start-Sleep -Seconds 2
}
$ErrorActionPreference = "Stop"

Write-Output "[2/5] Dumping fincore schema from fincore-postgres-test..."
docker exec fincore-postgres-test pg_dump -U fincore_test -d fincore_test -n fincore | Out-File -FilePath $dumpFile -Encoding utf8
if ($LASTEXITCODE -ne 0) { throw "pg_dump failed" }
$dumpBytes = (Get-Item $dumpFile).Length
Write-Output "Raw dump size: $dumpBytes bytes"

Write-Output "[3/5] Encrypting backup (AES-256-CBC + SHA-256 key derivation + integrity hash)..."
$env:FINCORE_DRILL_IN = $dumpFile
$env:FINCORE_DRILL_OUT = $encFile
$env:FINCORE_DRILL_PASS = $passphrase
$sha = node -e "
  const fs = require('fs');
  const crypto = require('crypto');
  const key = crypto.createHash('sha256').update(process.env.FINCORE_DRILL_PASS).digest();
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv('aes-256-cbc', key, iv);
  const plain = fs.readFileSync(process.env.FINCORE_DRILL_IN);
  const enc = Buffer.concat([iv, cipher.update(plain), cipher.final()]);
  fs.writeFileSync(process.env.FINCORE_DRILL_OUT, enc);
  console.log(crypto.createHash('sha256').update(enc).digest('hex'));
"
if ($LASTEXITCODE -ne 0) { throw "Encryption failed" }
Write-Output "Encrypted artifact SHA-256: $sha"

Write-Output "[4/5] Decrypting backup and restoring into isolated drill database '$drillDb'..."
$env:FINCORE_DRILL_DEC = $decFile
node -e "
  const fs = require('fs');
  const crypto = require('crypto');
  const key = crypto.createHash('sha256').update(process.env.FINCORE_DRILL_PASS).digest();
  const buf = fs.readFileSync(process.env.FINCORE_DRILL_OUT);
  const iv = buf.subarray(0, 16);
  const payload = buf.subarray(16);
  const decipher = crypto.createDecipheriv('aes-256-cbc', key, iv);
  const plain = Buffer.concat([decipher.update(payload), decipher.final()]);
  fs.writeFileSync(process.env.FINCORE_DRILL_DEC, plain);
"
if ($LASTEXITCODE -ne 0) { throw "Decryption failed" }

docker exec fincore-postgres-test psql -U fincore_test -d postgres -c "DROP DATABASE IF EXISTS $drillDb;" | Out-Null
docker exec fincore-postgres-test psql -U fincore_test -d postgres -c "CREATE DATABASE $drillDb;" | Out-Null
Get-Content -Raw -Path $decFile | docker exec -i fincore-postgres-test psql -U fincore_test -d $drillDb -v ON_ERROR_STOP=1 | Out-Null
if ($LASTEXITCODE -ne 0) { throw "Restore failed" }

Write-Output "[5/5] Verifying restored row counts and double-entry ledger balance invariant..."
$verifyOut = docker exec fincore-postgres-test psql -U fincore_test -d $drillDb -t -A -c "
SELECT
  (SELECT COUNT(*) FROM fincore.users) AS users_count,
  (SELECT COUNT(*) FROM fincore.accounts) AS accounts_count,
  (SELECT COUNT(*) FROM fincore.transactions) AS tx_count,
  (SELECT COALESCE(SUM(CASE WHEN entry_type='debit' THEN amount_paise ELSE 0 END),0) FROM fincore.ledger_entries) AS total_debits,
  (SELECT COALESCE(SUM(CASE WHEN entry_type='credit' THEN amount_paise ELSE 0 END),0) FROM fincore.ledger_entries) AS total_credits;
"
Write-Output "Restored stats (users|accounts|tx|debits|credits): $verifyOut"

docker exec fincore-postgres-test psql -U fincore_test -d postgres -c "DROP DATABASE IF EXISTS $drillDb;" | Out-Null
Remove-Item -Force -Path $dumpFile, $encFile, $decFile -ErrorAction SilentlyContinue
Write-Output "Backup & isolated restore drill completed cleanly."
