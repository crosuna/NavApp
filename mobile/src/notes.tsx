// User notes per site (access/gate codes and tips), stored on this device only.
// The plan moves these to a Supabase `site_notes` table once a backend is approved.
import AsyncStorage from "@react-native-async-storage/async-storage";
import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from "react";

export type NoteKind = "code" | "tip";

export type SiteNote = {
  id: string;
  siteId: string;
  kind: NoteKind;
  text: string;
  createdAt: string;
};

const STORAGE_KEY = "navapp.siteNotes.v1";

type NotesState = {
  notes: SiteNote[];
  loaded: boolean;
  add: (siteId: string, kind: NoteKind, text: string) => void;
  remove: (id: string) => void;
};

const NotesContext = createContext<NotesState | null>(null);

export function NotesProvider({ children }: { children: ReactNode }) {
  const [notes, setNotes] = useState<SiteNote[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    AsyncStorage.getItem(STORAGE_KEY)
      .then((raw) => {
        if (raw) setNotes(JSON.parse(raw));
      })
      .catch(() => {})
      .finally(() => setLoaded(true));
  }, []);

  const persist = useCallback((next: SiteNote[]) => {
    setNotes(next);
    AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next)).catch(() => {});
  }, []);

  const add = useCallback(
    (siteId: string, kind: NoteKind, text: string) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      const note: SiteNote = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        siteId,
        kind,
        text: trimmed,
        createdAt: new Date().toISOString(),
      };
      persist([note, ...notes]);
    },
    [notes, persist]
  );

  const remove = useCallback(
    (id: string) => persist(notes.filter((n) => n.id !== id)),
    [notes, persist]
  );

  return (
    <NotesContext.Provider value={{ notes, loaded, add, remove }}>
      {children}
    </NotesContext.Provider>
  );
}

export function useNotes(): NotesState {
  const ctx = useContext(NotesContext);
  if (!ctx) throw new Error("useNotes must be used inside NotesProvider");
  return ctx;
}

export function useSiteNotes(siteId: string) {
  const { notes, add, remove } = useNotes();
  const siteNotes = notes.filter((n) => n.siteId === siteId);
  return {
    notes: siteNotes,
    latestCode: siteNotes.find((n) => n.kind === "code") ?? null,
    add: (kind: NoteKind, text: string) => add(siteId, kind, text),
    remove,
  };
}
