import { signOut } from "@/lib/auth";
import { PortalLayout } from "./PortalLayout";

interface Props {
  clientName: string;
  clientEmail: string;
  pathBadge?: string | null;
  children: React.ReactNode;
}

export function PortalShell({ clientName, clientEmail, pathBadge, children }: Props) {
  const handleSignOut = async () => {
    "use server";
    await signOut({ redirectTo: "/login" });
  };

  return (
    <PortalLayout
      clientName={clientName}
      clientEmail={clientEmail}
      pathBadge={pathBadge}
      onSignOut={handleSignOut}
    >
      {children}
    </PortalLayout>
  );
}
