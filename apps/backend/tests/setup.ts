process.env.NODE_ENV = "test";
process.env.TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  "postgresql://fincore_test:fincore_test_password@localhost:5433/fincore_test";
process.env.TEST_DATABASE_SSL_MODE = process.env.TEST_DATABASE_SSL_MODE ?? "disable";
process.env.JWT_ACCESS_SECRET =
  process.env.JWT_ACCESS_SECRET ?? "test-only-access-secret-minimum-32-chars-ok";
