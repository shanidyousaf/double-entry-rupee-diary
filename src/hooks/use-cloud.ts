import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { CloudApi, type CloudClient, type Entitlement } from "@/lib/cloud-api";
import { CloudError, describeCloudError, toCloudError } from "@/lib/cloud-codec";
import { readSyncPreference, writeSyncPreference } from "@/lib/local-store";
import type { CloudController } from "@/hooks/use-ledger";

type SessionUser = { id: string; email?: string | undefined };
type AuthFailure = { message?: string; code?: string };

/** The slice of supabase.auth this app uses. */
interface AuthClient {
  auth: {
    getSession(): Promise<{ data: { session: { user: SessionUser } | null } }>;
    onAuthStateChange(cb: (event: string, session: { user: SessionUser } | null) => void): {
      data: { subscription: { unsubscribe(): void } };
    };
    signInWithOtp(args: {
      email: string;
      options?: { shouldCreateUser?: boolean };
    }): Promise<{ error: AuthFailure | null }>;
    verifyOtp(args: {
      email: string;
      token: string;
      type: "email";
    }): Promise<{ error: AuthFailure | null }>;
    signOut(): Promise<{ error: unknown }>;
  };
}

export type CloudStatus = "unavailable" | "signed-out" | "loading" | "ready" | "error";

export interface CloudState extends CloudController {
  status: CloudStatus;
  user: { id: string; email: string } | null;
  entitlement: Entitlement | null;
  hasCloudBook: boolean;
  /** The user chose Cloud Sync (stored on this device). */
  preferCloud: boolean;
  error: string | null;
  /** Step 1 of sign-in: email a one-time code. */
  sendCode(email: string): Promise<void>;
  /** Step 2 of sign-in: confirm the code from the email. */
  verifyCode(email: string, code: string): Promise<void>;
  signOut(): Promise<void>;
  /** Creates the cloud book if it does not exist yet (does not switch modes). */
  ensureBook(): Promise<string>;
  setPreferCloud(on: boolean): void;
  refresh(): Promise<void>;
}

function authMessage(error: AuthFailure): string {
  if (error.code === "over_email_send_rate_limit" || /rate limit/i.test(error.message ?? "")) {
    return "Too many attempts. Please wait a minute and try again.";
  }
  if (/expired|invalid/i.test(error.message ?? "")) {
    return "That code is not valid or has expired. Request a new one.";
  }
  return error.message || "Could not sign in. Please try again.";
}

export function useCloud(): CloudState {
  const [client, setClient] = useState<(AuthClient & CloudClient) | null>(null);
  const [clientChecked, setClientChecked] = useState(false);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [entitlement, setEntitlement] = useState<Entitlement | null>(null);
  const [bookId, setBookId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preferCloud, setPreferState] = useState(false);

  // Client-only: the Supabase client is created lazily and may be unconfigured (e.g. in tests).
  useEffect(() => {
    setPreferState(readSyncPreference() === "cloud");
    let unsubscribe: (() => void) | undefined;
    let cancelled = false;
    try {
      const c = supabase as unknown as AuthClient & CloudClient;
      void c.auth; // throws when the backend is not configured
      setClient(c);
      c.auth
        .getSession()
        .then(({ data }) => {
          if (!cancelled) setUser(data.session?.user ?? null);
        })
        .catch(() => undefined)
        .finally(() => {
          if (!cancelled) setClientChecked(true);
        });
      const { data } = c.auth.onAuthStateChange((_event, session) => {
        // Only record the session here; never call Supabase from inside this callback.
        setUser(session?.user ?? null);
      });
      unsubscribe = () => data.subscription.unsubscribe();
    } catch {
      setClientChecked(true);
    }
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, []);

  const api = useMemo(() => (client ? new CloudApi(client) : null), [client]);
  const userId = user?.id ?? null;

  const load = useCallback(async () => {
    if (!api || !userId) {
      setEntitlement(null);
      setBookId(null);
      return;
    }
    setLoading(true);
    try {
      const [ent, book] = await Promise.all([api.getEntitlement(userId), api.findPersonalBook()]);
      setEntitlement(ent);
      setBookId(book?.id ?? null);
      setError(null);
    } catch (err) {
      setError(describeCloudError(err));
    } finally {
      setLoading(false);
    }
  }, [api, userId]);

  useEffect(() => {
    void load();
  }, [load]);

  const sendCode = useCallback(
    async (email: string) => {
      if (!client) throw new CloudError("unknown", "Cloud Sync is not available in this build.");
      const { error: err } = await client.auth.signInWithOtp({
        email: email.trim(),
        options: { shouldCreateUser: true },
      });
      if (err) throw new CloudError("auth", authMessage(err), err.code);
    },
    [client],
  );

  const verifyCode = useCallback(
    async (email: string, code: string) => {
      if (!client) throw new CloudError("unknown", "Cloud Sync is not available in this build.");
      const { error: err } = await client.auth.verifyOtp({
        email: email.trim(),
        token: code.trim(),
        type: "email",
      });
      if (err) throw new CloudError("auth", authMessage(err), err.code);
    },
    [client],
  );

  const setPreferCloud = useCallback((on: boolean) => {
    writeSyncPreference(on ? "cloud" : "local");
    setPreferState(on);
  }, []);

  const signOut = useCallback(async () => {
    if (client) await client.auth.signOut();
    setEntitlement(null);
    setBookId(null);
  }, [client]);

  const ensureBook = useCallback(async () => {
    if (!api || !userId) throw new CloudError("auth", "Sign in to use Cloud Sync.");
    if (bookId) return bookId;
    // Guard against a book created on another device since this screen loaded.
    const existing = await api.findPersonalBook().catch((err) => {
      throw toCloudError(err);
    });
    const id = existing?.id ?? (await api.createPersonalBook());
    setBookId(id);
    return id;
  }, [api, userId, bookId]);

  const status: CloudStatus = !clientChecked
    ? "loading"
    : !client
      ? "unavailable"
      : !user
        ? "signed-out"
        : loading && !entitlement
          ? "loading"
          : error && !entitlement
            ? "error"
            : "ready";

  const active = status === "ready" && preferCloud && !!bookId && !!entitlement;

  return {
    status,
    user: user ? { id: user.id, email: user.email ?? "" } : null,
    entitlement,
    hasCloudBook: !!bookId,
    preferCloud,
    error,
    active,
    readOnly: !!entitlement && !entitlement.canSync,
    api,
    bookId,
    sendCode,
    verifyCode,
    signOut,
    ensureBook,
    setPreferCloud,
    refresh: load,
  };
}
