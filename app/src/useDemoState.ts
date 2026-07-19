import { useEffect, useRef, useState } from "react";
import type { ClientCommand, DemoState } from "./types";
import { applyMockCommand, createInitialMockState } from "./mock";

const MAX_BACKOFF_MS = 8000;

function wsUrl(): string {
  // Served by the demo server: ws(s)://<location.host>/ws
  // Vite dev (no server behind it): ws://localhost:8787/ws
  if (typeof window === "undefined") return "ws://localhost:8787/ws";
  const isViteDev = window.location.port === "5173";
  if (isViteDev) return "ws://localhost:8787/ws";
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${window.location.host}/ws`;
}

export interface DemoConnection {
  state: DemoState | null;
  connected: boolean;
  mock: boolean;
  send: (cmd: ClientCommand) => void;
}

function browserSimulationRequested(): boolean {
  if (typeof window === "undefined") return false;
  const explicitlyRequested =
    new URLSearchParams(window.location.search).get("mock") === "1";
  const isGitHubPages = window.location.hostname.endsWith(".github.io");
  return explicitlyRequested || isGitHubPages;
}

export function useDemoState(): DemoConnection {
  const mockRequested = browserSimulationRequested();

  const [state, setState] = useState<DemoState | null>(() =>
    mockRequested ? createInitialMockState() : null
  );
  const [connected, setConnected] = useState(false);
  const [mock, setMock] = useState(mockRequested);
  const wsRef = useRef<WebSocket | null>(null);
  const attemptRef = useRef(0);
  const mockRef = useRef(mockRequested);
  const stateRef = useRef<DemoState | null>(null);
  stateRef.current = state;

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    // Pages and ?mock=1 are self-contained browser simulations. Do not make a
    // misleading WebSocket attempt to the static host before showing the demo.
    if (mockRequested) {
      return () => {
        cancelled = true;
      };
    }

    function scheduleReconnect() {
      if (cancelled || mockRef.current) return;
      const delay = Math.min(1000 * 2 ** attemptRef.current, MAX_BACKOFF_MS);
      attemptRef.current += 1;
      timer = setTimeout(connect, delay);
    }

    function fallBackToMock() {
      if (!mockRequested || cancelled) return;
      mockRef.current = true;
      setMock(true);
      setConnected(false);
      setState(createInitialMockState());
    }

    function connect() {
      if (cancelled) return;
      let ws: WebSocket;
      try {
        ws = new WebSocket(wsUrl());
      } catch {
        fallBackToMock();
        scheduleReconnect();
        return;
      }
      wsRef.current = ws;

      ws.onopen = () => {
        if (cancelled) return;
        attemptRef.current = 0;
        mockRef.current = false;
        setMock(false);
        setConnected(true);
      };
      ws.onmessage = (ev) => {
        if (cancelled) return;
        try {
          const parsed = JSON.parse(ev.data) as DemoState;
          setState(parsed);
        } catch {
          // ignore malformed frame
        }
      };
      ws.onerror = () => {
        fallBackToMock();
      };
      ws.onclose = () => {
        if (cancelled) return;
        setConnected(false);
        fallBackToMock();
        scheduleReconnect();
      };
    }

    connect();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      wsRef.current?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function send(cmd: ClientCommand) {
    if (mockRef.current) {
      setState((prev) => (prev ? applyMockCommand(prev, cmd) : prev));
      return;
    }
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(cmd));
    }
  }

  return { state, connected, mock, send };
}
