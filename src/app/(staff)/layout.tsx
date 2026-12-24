import { RoleShell } from "@/components/layout/RoleShell";
import { ThemeProvider } from "@/components/theme/ThemeProvider";
import { AppLockProvider } from "@/components/auth/AppLockProvider";

export default function StaffLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <ThemeProvider>
      <AppLockProvider>
        <RoleShell>{children}</RoleShell>
      </AppLockProvider>
    </ThemeProvider>
  );
}
