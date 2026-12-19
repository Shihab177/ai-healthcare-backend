-- Local development only: `prisma migrate dev` needs to create a temporary
-- shadow database, so the app user may create/drop databases locally.
GRANT ALL PRIVILEGES ON *.* TO 'healthcare'@'%';
FLUSH PRIVILEGES;
