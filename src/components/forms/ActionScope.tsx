"use client";

import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";

import type { ActionState } from "./action-state";
import { ActionMessages } from "./ActionMessages";

type Report = (state: ActionState) => void;

const ReportContext = createContext<Report | null>(null);

export function ActionScope({ children }: Readonly<{ children: ReactNode }>) {
  const [answer, setAnswer] = useState<ActionState | null>(null);
  const messageRef = useRef<HTMLDivElement>(null);
  const report = useCallback((state: ActionState) => {
    setAnswer(state);
  }, []);

  useEffect(() => {
    if (answer !== null) messageRef.current?.scrollIntoView({ block: "center" });
  }, [answer]);

  return (
    <ReportContext.Provider value={report}>
      <div ref={messageRef}>{answer !== null && <ActionMessages state={answer} />}</div>
      {children}
    </ReportContext.Provider>
  );
}

/** The screen's answer shelf, or null where a form has no screen around it (its own answer is shown then). */
export function useReportAnswer(): Report | null {
  return useContext(ReportContext);
}
