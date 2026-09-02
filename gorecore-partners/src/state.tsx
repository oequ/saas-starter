import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

import { createDemoEngine } from './domain/engine';
import { MockCommerceAdapter } from './domain/mock-commerce';
import type { Actor, PartnerRecord } from './ports/partner-port';

const engineSingleton = createDemoEngine();
const mockSingleton = new MockCommerceAdapter(engineSingleton);

interface AppState {
  engine: typeof engineSingleton;
  mock: MockCommerceAdapter;
  actor: Actor;
  setActor: (actor: Actor) => void;
  partners: readonly PartnerRecord[];
  refresh: () => void;
  tick: number;
}

const Ctx = createContext<AppState | null>(null);

export function AppStateProvider({ children }: { children: ReactNode }) {
  const [tick, setTick] = useState(0);
  const [actor, setActor] = useState<Actor>({ kind: 'admin' });
  const refresh = useCallback(() => setTick((n) => n + 1), []);
  const value = useMemo(() => {
    const partners = engineSingleton.listPartners({ kind: 'admin' });
    return {
      engine: engineSingleton,
      mock: mockSingleton,
      actor,
      setActor,
      partners,
      refresh,
      tick,
    };
  }, [actor, tick, refresh]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAppState(): AppState {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('AppStateProvider required');
  return ctx;
}
