\getenv migration_password MIGRATION_PASSWORD
\getenv web_password WEB_PASSWORD
\getenv worker_password WORKER_PASSWORD

SELECT 'CREATE ROLE ' || quote_ident(name) || ' LOGIN'
FROM (VALUES ('beastyard_migrate'), ('beastyard_web'), ('beastyard_worker')) AS roles(name)
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = roles.name)
\gexec

ALTER ROLE beastyard_migrate PASSWORD :'migration_password';
ALTER ROLE beastyard_web PASSWORD :'web_password';
ALTER ROLE beastyard_worker PASSWORD :'worker_password';
ALTER DATABASE beastyard OWNER TO beastyard_migrate;
GRANT CONNECT ON DATABASE beastyard TO beastyard_web, beastyard_worker;
GRANT CREATE ON DATABASE beastyard TO beastyard_worker;
GRANT USAGE ON SCHEMA public TO beastyard_web, beastyard_worker;
ALTER DEFAULT PRIVILEGES FOR ROLE beastyard_migrate IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO beastyard_web, beastyard_worker;
ALTER DEFAULT PRIVILEGES FOR ROLE beastyard_migrate IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO beastyard_web, beastyard_worker;
