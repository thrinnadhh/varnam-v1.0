import { RoleShell } from "@/components/layout/RoleShell";
import { ThemeProvider } from "@/components/theme/ThemeProvider";

export default function StaffLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <ThemeProvider>
      <RoleShell>{children}</RoleShell>
    </ThemeProvider>
  );
}
