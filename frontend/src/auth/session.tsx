import { createContext, useContext } from "react";
import type { Me } from "../api";

/** The signed-in user and sign-in mode, shared with the header and pages. */
export const SessionContext = createContext<Me>({ auth: "none", warehouse: "bigquery", user: null });

export function useSession(): Me {
  return useContext(SessionContext);
}
