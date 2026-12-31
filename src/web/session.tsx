import { createContext, useContext } from "react";
import type { Me, PaymentsToHandle, Property } from "../shared/api";

export interface Session {
  me: Me;
  property: Property;
  canManage: boolean;
  selectProperty: (id: string) => void;
  reload: () => Promise<void>;
  payments: { data?: PaymentsToHandle; error: string; reload: () => Promise<void> };
}

export const SessionContext = createContext<Session | null>(null);

export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error("useSession outside of the signed-in layout");
  return session;
}
