-- Runs once, when the Postgres volume is created. The database `forge` comes from POSTGRES_DB.
CREATE DATABASE forge_test OWNER forge;
-- The API tests use their own database, as the db tests empty forge_test while they run.
CREATE DATABASE forge_api_test OWNER forge;
