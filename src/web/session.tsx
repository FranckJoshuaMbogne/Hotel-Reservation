import { createContext, useContext } from "react";
import type { Desk, Me, PaymentsToHandle, Property } from "../shared/api";

interface Live<T> {
  data?: T;
  error: string;
  reload: () => Promise<void>;
}

export interface Session {
  me: Me;
  property: Property;
  canManage: boolean;
  selectProperty: (id: string) => void;
  reload: () => Promise<void>;
  payments: Live<PaymentsToHandle>;
  desk: Live<Desk>;
}

export const SessionContext = createContext<Session | null>(null);

export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error("useSession outside of the signed-in layout");
  return session;
}
