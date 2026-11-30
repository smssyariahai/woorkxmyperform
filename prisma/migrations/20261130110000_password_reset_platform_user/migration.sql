-- Forgot-password untuk akun PlatformUser (master): token reset kini bisa
-- menunjuk ke PlatformUser tanpa baris User legacy. userId jadi opsional;
-- platformUserId menyimpan id PlatformUser (tanpa FK lintas-database).
ALTER TABLE "PasswordResetToken" ALTER COLUMN "userId" DROP NOT NULL;
ALTER TABLE "PasswordResetToken" ADD COLUMN "platformUserId" TEXT;
