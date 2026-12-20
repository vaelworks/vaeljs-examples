import { isFileSync, readTextFileSync, rmSync, writeFileAtomicSync } from "vael:fs";

export interface SessionFile {
  token: string;
  username: string;
  mode: "sqlite" | "api";
  apiUrl?: string;
}

export function readSession(sessionPath: string): SessionFile | null {
  if (!isFileSync(sessionPath)) {
    return null;
  }
  try {
    const raw = JSON.parse(readTextFileSync(sessionPath)) as Partial<SessionFile>;
    if (typeof raw.token !== "string" || typeof raw.username !== "string") {
      return null;
    }
    return {
      token: raw.token,
      username: raw.username,
      mode: raw.mode === "api" ? "api" : "sqlite",
      apiUrl: typeof raw.apiUrl === "string" ? raw.apiUrl : undefined,
    };
  } catch {
    return null;
  }
}

export function writeSession(sessionPath: string, session: SessionFile): void {
  writeFileAtomicSync(sessionPath, JSON.stringify(session, null, 2) + "\n");
}

export function clearSession(sessionPath: string): void {
  if (isFileSync(sessionPath)) {
    rmSync(sessionPath);
  }
}
