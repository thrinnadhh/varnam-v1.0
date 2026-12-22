import { RoleShell } from "@/components/layout/RoleShell";

export default function StaffLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <RoleShell>{children}</RoleShell>;
}
