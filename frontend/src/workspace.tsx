import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Pin, PinKind, Work, workspace } from "./api";

interface Workspace {
  pins: Pin[];
  isPinned: (kind: PinKind, ref: string) => boolean;
  togglePin: (kind: PinKind, ref: string) => void;
  /** Note what the user is working on, so the Library and the menu can take them back to it. */
  record: (work: Pick<Work, "module" | "ref" | "detail" | "path">) => void;
}

const Context = createContext<Workspace>({
  pins: [], isPinned: () => false, togglePin: () => undefined, record: () => undefined,
});
export const useWorkspace = () => useContext(Context);

const RECORD_DELAY_MS = 800;

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [pins, setPins] = useState<Pin[]>([]);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => { workspace.pins().then(setPins).catch(() => undefined); }, []);

  const isPinned = useCallback((kind: PinKind, ref: string) => pins.some((p) => p.kind === kind && p.ref === ref), [pins]);
  const togglePin = useCallback((kind: PinKind, ref: string) => {
    workspace.setPin(kind, ref, !pins.some((p) => p.kind === kind && p.ref === ref)).then(setPins).catch(() => undefined);
  }, [pins]);
  const record = useCallback((work: Parameters<Workspace["record"]>[0]) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { workspace.record(work).catch(() => undefined); }, RECORD_DELAY_MS);
  }, []);

  const value = useMemo(() => ({ pins, isPinned, togglePin, record }), [pins, isPinned, togglePin, record]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

/** Record the current page as recent work whenever its address or description changes. */
export function useRecordWork(work: Parameters<Workspace["record"]>[0] | null) {
  const { record } = useWorkspace();
  const key = work ? JSON.stringify(work) : "";
  useEffect(() => { if (key) record(JSON.parse(key)); }, [key, record]);
}
