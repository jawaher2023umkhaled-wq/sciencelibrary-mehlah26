import React, { createContext, useContext, useState, useEffect, useRef, useCallback } from 'react';
import { UserProfile, UserRole } from '../types';
import { storageService } from '../services/storageService';
import { supabase } from '../services/supabase';

interface AuthContextType {
  user: UserProfile | null;
  isAuthenticated: boolean;
  isLoadingAuth: boolean;
  role: UserRole;
  login: (email: string, password?: string, role?: UserRole, displayName?: string) => Promise<{ success: boolean; error?: string }>;
  register: (name: string, email: string, password?: string, school?: string) => Promise<{ success: boolean; error?: string }>;
  googleSignIn: () => Promise<boolean>;
  resetPassword: (email: string) => Promise<boolean>;
  logout: () => Promise<void>;
  switchRole: (role: UserRole) => void;
  allUsers: UserProfile[];
  updateUserRole: (userId: string, newRole: UserRole) => void;
  adminEmail: string;
  setAdminEmail: (email: string) => void;
}

const STORAGE_KEY_AUTH = 'maktabat_aloloom_current_user_v3';
const STORAGE_KEY_USERS = 'maktabat_aloloom_registered_users_v3';

export const OFFICIAL_ADMIN_EMAIL = 'sciencelibrary8@gmail.com';
export const FORBIDDEN_ADMIN_EMAIL = 'jawaher2023umkhaled@gmail.com';

// Temporary in-memory [DIAG] store shared with ReviewWorkflowPage (never persisted, masks sensitive data)
export interface DiagLogEntry {
  id: number;
  source: 'AuthContext' | 'ReviewWorkflowPage';
  stage: string;
  tMs: number;
  timeIso: string;
  details: Record<string, unknown>;
}

const MAX_DIAG_ENTRIES = 200;
const diagLogBuffer: DiagLogEntry[] = [];
let diagLogSeq = 0;
const diagListeners = new Set<() => void>();

const sanitizeDiagValue = (key: string, value: unknown): unknown => {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    if (
      /access_?token|refresh_?token|apikey|password|secret|authorization|bearer|email/i.test(key) &&
      !/^has[A-Z]/.test(key)
    ) {
      return '[REDACTED]';
    }
    if (/^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/.test(value)) {
      return '[REDACTED_JWT]';
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item, idx) => sanitizeDiagValue(String(idx), item));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = sanitizeDiagValue(k, v);
    }
    return out;
  }
  return value;
};

export const pushDiagLog = (
  source: 'AuthContext' | 'ReviewWorkflowPage',
  stage: string,
  details?: Record<string, unknown>
) => {
  const tMs = typeof performance !== 'undefined' ? Math.round(performance.now()) : Date.now();
  const safeDetails = sanitizeDiagValue('root', details ?? {}) as Record<string, unknown>;
  const entry: DiagLogEntry = {
    id: ++diagLogSeq,
    source,
    stage,
    tMs,
    timeIso: new Date().toISOString(),
    details: safeDetails
  };
  diagLogBuffer.push(entry);
  if (diagLogBuffer.length > MAX_DIAG_ENTRIES) {
    diagLogBuffer.splice(0, diagLogBuffer.length - MAX_DIAG_ENTRIES);
  }
  console.info(`[DIAG][${source}][+${tMs}ms] ${stage}`, safeDetails);
  diagListeners.forEach(listener => {
    try {
      listener();
    } catch {
      // Ignore diagnostic subscriber render errors
    }
  });
};

export const getDiagLogs = (): DiagLogEntry[] => [...diagLogBuffer];

export const clearDiagLogs = () => {
  diagLogBuffer.length = 0;
  diagListeners.forEach(listener => {
    try {
      listener();
    } catch {
      // Ignore diagnostic subscriber render errors
    }
  });
};

export const subscribeDiagLogs = (listener: () => void): (() => void) => {
  diagListeners.add(listener);
  return () => {
    diagListeners.delete(listener);
  };
};

// Temporary diagnostic logger for live /review session trace (never logs access_token or secrets)
const logAuthDiag = (stage: string, details?: Record<string, unknown>) => {
  pushDiagLog('AuthContext', stage, details);
};

export const isAuthorizedAdmin = (email?: string | null): boolean => {
  if (!email) return false;
  const clean = email.trim().toLowerCase();
  if (clean === FORBIDDEN_ADMIN_EMAIL) return false;
  return clean === OFFICIAL_ADMIN_EMAIL;
};

/**
 * Computes a strictly verified and trusted security role for the given user profile.
 * - Only the official admin email (sciencelibrary8@gmail.com) can ever hold administrator privileges.
 * - Any unauthorized user claiming or spoofing administrator/admin role is forced to 'user'.
 * - Reviewer role is honored only when resolved from public.user_roles.
 */
export const computeTrustedRole = (userProfile: UserProfile | null): UserRole => {
  if (!userProfile || !userProfile.email) return 'user';
  const cleanEmail = userProfile.email.trim().toLowerCase();

  // 1. Strict Administrator binding: Only sciencelibrary8@gmail.com can hold admin permissions
  if (isAuthorizedAdmin(cleanEmail)) {
    return 'administrator';
  }

  // 2. Strict Protection: Any non-authorized email can NEVER hold administrator or admin role
  if (userProfile.role === 'administrator' || userProfile.role === 'admin') {
    return 'user';
  }

  // 3. Reviewer role is only permitted for non-admin users when verified from public.user_roles
  if (userProfile.role === 'reviewer') {
    return 'reviewer';
  }

  return 'user';
};

type SupabaseAuthUserShape = {
  id: string;
  email?: string;
  user_metadata?: Record<string, unknown>;
  created_at?: string;
  last_sign_in_at?: string;
};

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [adminEmail, setAdminEmailState] = useState<string>(() => OFFICIAL_ADMIN_EMAIL);
  // Default user state is strictly unauthenticated (null) on app initialization
  const [user, setUser] = useState<UserProfile | null>(null);
  const [isLoadingAuth, setIsLoadingAuth] = useState<boolean>(true);
  // Ephemeral UI-only preview role strictly for the official administrator (never persisted or used to alter user.role)
  const [adminPreviewRole, setAdminPreviewRole] = useState<UserRole | null>(null);

  const authSeqRef = useRef<number>(0);
  const isMountedRef = useRef<boolean>(true);
  const currentUserIdRef = useRef<string | null>(null);

  // Stored registered accounts list for admin directory display (never used as auth/role proof)
  const [users, setUsers] = useState<UserProfile[]>(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY_USERS);
      if (stored) {
        const parsed = JSON.parse(stored) as UserProfile[];
        return Array.isArray(parsed)
          ? parsed.map(u => ({
              ...u,
              role: isAuthorizedAdmin(u.email) ? 'administrator' : 'user'
            }))
          : [];
      }
    } catch (e) {
      console.error(e);
    }
    return [];
  });

  // Resolve authoritative role strictly from OFFICIAL_ADMIN_EMAIL or Supabase public.user_roles.
  // Never reads user_metadata.role or localStorage. Fails closed to 'user'.
  const fetchAuthoritativeRole = useCallback(async (authUser: { id: string; email?: string | null }): Promise<UserRole> => {
    const startMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (isAuthorizedAdmin(authUser.email)) {
      logAuthDiag('fetchAuthoritativeRole:result', {
        userId: authUser.id,
        source: 'official_admin_email',
        role: 'administrator',
        durationMs: Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - startMs)
      });
      return 'administrator';
    }

    try {
      const { data, error } = await supabase
        .from('user_roles')
        .select('role')
        .eq('user_id', authUser.id)
        .eq('role', 'reviewer')
        .maybeSingle();

      const durationMs = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - startMs);

      if (error) {
        console.warn('تعذر التحقق من دور المراجع في public.user_roles:', error.message);
        logAuthDiag('fetchAuthoritativeRole:error', {
          userId: authUser.id,
          source: 'user_roles',
          resolvedRole: 'user',
          errorCode: (error as { code?: string }).code ?? null,
          errorMessage: error.message,
          durationMs
        });
        return 'user';
      }

      if (data && data.role === 'reviewer') {
        logAuthDiag('fetchAuthoritativeRole:result', {
          userId: authUser.id,
          source: 'user_roles',
          role: 'reviewer',
          hasRow: true,
          durationMs
        });
        return 'reviewer';
      }

      logAuthDiag('fetchAuthoritativeRole:result', {
        userId: authUser.id,
        source: 'user_roles',
        role: 'user',
        hasRow: false,
        durationMs
      });
      return 'user';
    } catch (err) {
      console.warn('خطأ غير متوقع أثناء قراءة صلاحية المستخدم من Supabase:', err);
      logAuthDiag('fetchAuthoritativeRole:exception', {
        userId: authUser.id,
        resolvedRole: 'user',
        error: err instanceof Error ? err.message : String(err)
      });
      return 'user';
    }
  }, []);

  // Map Supabase User to Platform UserProfile using only verified role
  const mapSupabaseUserToProfile = (authUser: SupabaseAuthUserShape, verifiedRole: UserRole): UserProfile => {
    const email = (authUser.email || '').trim().toLowerCase();
    const isAdmin = isAuthorizedAdmin(email);
    const assignedRole: UserRole = isAdmin
      ? 'administrator'
      : verifiedRole === 'reviewer'
      ? 'reviewer'
      : 'user';
    const assignedDisplayName =
      (authUser.user_metadata?.displayName as string) ||
      (authUser.user_metadata?.full_name as string) ||
      (isAdmin ? 'مدير مكتبة العلوم الرقمية' : email.split('@')[0]);

    return {
      id: authUser.id,
      uid: authUser.id,
      displayName: assignedDisplayName,
      email,
      role: assignedRole,
      photoURL: (authUser.user_metadata?.avatar_url as string) || undefined,
      avatar: (authUser.user_metadata?.avatar_url as string) || undefined,
      school: (authUser.user_metadata?.school as string) || 'مدرسة محلاح للبنات (5–12)',
      createdAt: authUser.created_at || new Date().toISOString(),
      lastLoginAt: authUser.last_sign_in_at || new Date().toISOString()
    };
  };

  const clearAuthState = useCallback(() => {
    currentUserIdRef.current = null;
    setUser(null);
    setAdminPreviewRole(null);
    try {
      localStorage.removeItem(STORAGE_KEY_AUTH);
      localStorage.removeItem('maktabat_aloloom_current_user_v2');
    } catch (e) {
      console.error(e);
    }
  }, []);

  // Resolve and apply authenticated user + database role with monotonic sequence guard against races
  const syncVerifiedUser = useCallback(
    async (
      authUser: SupabaseAuthUserShape,
      seq: number,
      options?: { verifySessionWithServer?: boolean }
    ): Promise<UserProfile | null> => {
      let verifiedAuthUser = authUser;
      logAuthDiag('syncVerifiedUser:start', {
        seq,
        activeSeq: authSeqRef.current,
        authUserId: authUser.id,
        verifySessionWithServer: Boolean(options?.verifySessionWithServer)
      });

      if (options?.verifySessionWithServer) {
        const getUserStart = typeof performance !== 'undefined' ? performance.now() : Date.now();
        const { data: userData, error: userErr } = await supabase.auth.getUser();
        const getUserDurationMs = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - getUserStart);
        const aborted = !isMountedRef.current || seq !== authSeqRef.current;

        logAuthDiag('syncVerifiedUser:getUser', {
          seq,
          activeSeq: authSeqRef.current,
          ok: !userErr && Boolean(userData?.user),
          getUserId: userData?.user?.id ?? null,
          errorMessage: userErr?.message ?? null,
          errorStatus: (userErr as { status?: number } | null)?.status ?? null,
          durationMs: getUserDurationMs,
          aborted
        });

        if (aborted) {
          return null;
        }
        if (userErr || !userData?.user) {
          console.warn('Supabase getUser verification failed:', userErr?.message);
          clearAuthState();
          return null;
        }
        verifiedAuthUser = userData.user;
      }

      const verifiedRole = await fetchAuthoritativeRole(verifiedAuthUser);
      if (!isMountedRef.current || seq !== authSeqRef.current) {
        logAuthDiag('syncVerifiedUser:aborted_after_role', {
          seq,
          activeSeq: authSeqRef.current,
          isMounted: isMountedRef.current,
          verifiedRole
        });
        return null;
      }

      const profile = mapSupabaseUserToProfile(verifiedAuthUser, verifiedRole);
      profile.role = computeTrustedRole(profile);

      const previousUserId = currentUserIdRef.current;
      currentUserIdRef.current = profile.id;

      if (previousUserId !== profile.id || !isAuthorizedAdmin(profile.email)) {
        setAdminPreviewRole(null);
      }

      logAuthDiag('syncVerifiedUser:apply_profile', {
        seq,
        previousUserId,
        userId: profile.id,
        verifiedRole,
        computedRole: profile.role
      });

      setUser(profile);
      setUsers(prev => {
        if (prev.some(u => u.id === profile.id || u.email.toLowerCase() === profile.email.toLowerCase())) {
          return prev.map(u => (u.id === profile.id ? { ...u, ...profile } : u));
        }
        return [...prev, profile];
      });

      return profile;
    },
    [clearAuthState, fetchAuthoritativeRole]
  );

  // Require active authentication check via Supabase on initialization and auth state transitions
  useEffect(() => {
    isMountedRef.current = true;
    const pendingTimers = new Set<number>();

    async function checkSupabaseSession() {
      const seq = ++authSeqRef.current;
      setIsLoadingAuth(true);
      logAuthDiag('checkSupabaseSession:start', { seq });

      try {
        // Clear any legacy or cached auth payloads; localStorage is never proof of authentication
        localStorage.removeItem('maktabat_aloloom_current_user_v2');
        localStorage.removeItem(STORAGE_KEY_AUTH);

        const { data: { session }, error } = await supabase.auth.getSession();
        const stale = !isMountedRef.current || seq !== authSeqRef.current;

        logAuthDiag('checkSupabaseSession:getSession', {
          seq,
          activeSeq: authSeqRef.current,
          hasSession: Boolean(session),
          hasAccessToken: Boolean(session?.access_token),
          sessionUserId: session?.user?.id ?? null,
          errorMessage: error?.message ?? null,
          abortedByStaleSeq: stale
        });

        if (stale) {
          return;
        }

        if (error) {
          console.warn('Supabase getSession warning:', error.message);
        }

        if (session?.access_token && session?.user) {
          await syncVerifiedUser(session.user, seq, { verifySessionWithServer: true });
        } else {
          clearAuthState();
        }
      } catch (err) {
        console.error('Active authentication check error:', err);
        logAuthDiag('checkSupabaseSession:exception', {
          seq,
          error: err instanceof Error ? err.message : String(err)
        });
        if (isMountedRef.current && seq === authSeqRef.current) {
          clearAuthState();
        }
      } finally {
        const willClearLoading = isMountedRef.current && seq === authSeqRef.current;
        logAuthDiag('checkSupabaseSession:finally', {
          seq,
          activeSeq: authSeqRef.current,
          willSetIsLoadingAuthFalse: willClearLoading
        });
        if (willClearLoading) {
          setIsLoadingAuth(false);
        }
      }
    }

    checkSupabaseSession();

    // Listen for auth state changes from Supabase
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      logAuthDiag('onAuthStateChange:event', {
        event,
        hasSession: Boolean(session),
        hasAccessToken: Boolean(session?.access_token),
        sessionUserId: session?.user?.id ?? null,
        currentUserId: currentUserIdRef.current,
        activeSeq: authSeqRef.current
      });

      if (event === 'INITIAL_SESSION') {
        logAuthDiag('onAuthStateChange:ignored_initial_session', {
          hasSession: Boolean(session),
          hasAccessToken: Boolean(session?.access_token)
        });
        return;
      }

      if (event === 'SIGNED_OUT' || !session?.user || !session?.access_token) {
        authSeqRef.current += 1;
        logAuthDiag('onAuthStateChange:clear_session', {
          event,
          newSeq: authSeqRef.current
        });
        if (isMountedRef.current) {
          clearAuthState();
          setIsLoadingAuth(false);
        }
        return;
      }

      const seq = ++authSeqRef.current;
      const isUserSwitch = currentUserIdRef.current !== session.user.id;

      logAuthDiag('onAuthStateChange:schedule_sync', {
        event,
        seq,
        isUserSwitch,
        sessionUserId: session.user.id,
        previousUserId: currentUserIdRef.current
      });

      if (isMountedRef.current && isUserSwitch) {
        // Prevent showing a stale user or unverified privilege while resolving the new session's DB role
        currentUserIdRef.current = null;
        setUser(null);
        setAdminPreviewRole(null);
        setIsLoadingAuth(true);
      }

      const sessionUser = session.user;
      // Defer Supabase auth/DB requests outside the synchronous onAuthStateChange callback
      // so the Supabase client releases its internal auth lock first.
      const timerId = window.setTimeout(() => {
        pendingTimers.delete(timerId);
        if (!isMountedRef.current || seq !== authSeqRef.current) {
          logAuthDiag('onAuthStateChange:timer_skipped_stale', {
            event,
            seq,
            activeSeq: authSeqRef.current,
            isMounted: isMountedRef.current
          });
          return;
        }
        void (async () => {
          try {
            await syncVerifiedUser(sessionUser, seq, { verifySessionWithServer: true });
          } catch (err) {
            console.error('Auth state change resolution error:', err);
            if (isMountedRef.current && seq === authSeqRef.current) {
              clearAuthState();
            }
          } finally {
            const willClearLoading = isMountedRef.current && seq === authSeqRef.current;
            logAuthDiag('onAuthStateChange:timer_finally', {
              event,
              seq,
              activeSeq: authSeqRef.current,
              willSetIsLoadingAuthFalse: willClearLoading
            });
            if (willClearLoading) {
              setIsLoadingAuth(false);
            }
          }
        })();
      }, 0);
      pendingTimers.add(timerId);
    });

    return () => {
      isMountedRef.current = false;
      authSeqRef.current += 1;
      pendingTimers.forEach(id => window.clearTimeout(id));
      pendingTimers.clear();
      subscription.unsubscribe();
    };
  }, [clearAuthState, syncVerifiedUser]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_USERS, JSON.stringify(users));
    } catch (e) {
      console.error(e);
    }
  }, [users]);

  const setAdminEmail = (newEmail: string) => {
    storageService.setAdminEmail(newEmail);
    setAdminEmailState(newEmail);
  };

  // Login via Supabase active authentication and verified public.user_roles lookup
  const login = async (email: string, password?: string): Promise<{ success: boolean; error?: string }> => {
    const cleanEmail = email.trim().toLowerCase();

    if (!password) {
      return { success: false, error: 'يرجى إدخال كلمة المرور' };
    }

    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: cleanEmail,
        password
      });

      if (error) {
        return { success: false, error: error.message };
      }

      if (data?.session?.access_token && data?.user) {
        const seq = ++authSeqRef.current;
        logAuthDiag('login:session_obtained', {
          seq,
          hasAccessToken: Boolean(data.session.access_token),
          userId: data.user.id
        });
        if (currentUserIdRef.current !== data.user.id) {
          currentUserIdRef.current = null;
          setUser(null);
          setAdminPreviewRole(null);
        }
        setIsLoadingAuth(true);

        try {
          const profile = await syncVerifiedUser(data.user, seq, { verifySessionWithServer: false });
          if (seq !== authSeqRef.current) {
            return { success: !!currentUserIdRef.current };
          }
          if (!profile) {
            return { success: false, error: 'تعذر التحقق من جلسة المستخدم وصلاحياته' };
          }
          return { success: true };
        } finally {
          if (isMountedRef.current && seq === authSeqRef.current) {
            setIsLoadingAuth(false);
          }
        }
      }

      return { success: false, error: 'تعذر الحصول على جلسة دخول نشطة من Supabase' };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      return { success: false, error: message };
    }
  };

  // Google Sign-In with Supabase
  const googleSignIn = async (): Promise<boolean> => {
    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: window.location.origin
        }
      });
      if (error) {
        console.warn('Supabase Google OAuth:', error.message);
        return false;
      }
      return true;
    } catch (e) {
      console.error(e);
      return false;
    }
  };

  const resetPassword = async (email: string): Promise<boolean> => {
    const cleanEmail = email.trim().toLowerCase();
    try {
      await supabase.auth.resetPasswordForEmail(cleanEmail);
    } catch (err) {
      console.warn('Supabase reset password:', err);
    }
    return true;
  };

  // Register via Supabase (never grants or trusts user_metadata.role)
  const register = async (name: string, email: string, password?: string, school?: string): Promise<{ success: boolean; error?: string }> => {
    const cleanEmail = email.trim().toLowerCase();

    if (!password || password.length < 6) {
      return { success: false, error: 'يجب أن تتكون كلمة المرور من 6 أحرف أو أرقام على الأقل' };
    }

    try {
      const { data, error } = await supabase.auth.signUp({
        email: cleanEmail,
        password,
        options: {
          data: {
            displayName: name.trim(),
            school: school || 'مدرسة محلاح للبنات (5–12)'
          }
        }
      });

      if (error) {
        return { success: false, error: error.message };
      }

      if (data?.session?.access_token && data?.user) {
        const seq = ++authSeqRef.current;
        currentUserIdRef.current = null;
        setUser(null);
        setAdminPreviewRole(null);
        setIsLoadingAuth(true);

        try {
          const profile = await syncVerifiedUser(data.user, seq, { verifySessionWithServer: false });
          if (seq !== authSeqRef.current) {
            return { success: !!currentUserIdRef.current };
          }
          if (!profile) {
            return { success: false, error: 'تعذر التحقق من جلسة التسجيل الجديدة' };
          }
          return { success: true };
        } finally {
          if (isMountedRef.current && seq === authSeqRef.current) {
            setIsLoadingAuth(false);
          }
        }
      } else if (data?.user) {
        return {
          success: true,
          error: 'تم تسجيل الحساب بنجاح. إذا كان تأكيد البريد مفعلاً، يرجى مراجعة بريدك الإلكتروني.'
        };
      }

      return { success: false, error: 'تعذر إنشاء الحساب في Supabase' };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      return { success: false, error: message };
    }
  };

  // Logout via Supabase
  const logout = async () => {
    authSeqRef.current += 1;
    clearAuthState();
    setIsLoadingAuth(false);

    try {
      await supabase.auth.signOut();
    } catch (e) {
      console.warn('Supabase signOut error:', e);
    }
  };

  const switchRole = (newRole: UserRole) => {
    if (!user) return;
    // SECURITY HARDENING: Non-admin users are strictly forbidden from switching or previewing roles
    if (!isAuthorizedAdmin(user.email)) {
      console.warn('تنبيه أمني: محاولة غير مصرح بها لتبديل الأدوار تم حظرها.');
      return;
    }

    // View-only UI preview strictly for the official administrator in memory:
    // Never mutates user.role, never writes to localStorage, and never alters DB privileges.
    if (newRole === 'user' || newRole === 'reviewer') {
      setAdminPreviewRole(newRole);
    } else {
      setAdminPreviewRole(null);
    }
  };

  const updateUserRole = (_userId: string, _newRole: UserRole) => {
    if (!user || !isAuthorizedAdmin(user.email)) {
      console.warn('تنبيه أمني: لا يمكن تعديل أدوار المستخدمين إلا من حساب المديرة الرسمي.');
      return;
    }

    // SECURITY HARDENING: Prevent client-side or localStorage privilege escalation.
    // Reviewer role assignments must be managed exclusively in Supabase public.user_roles.
    console.warn('تنبيه أمني: يتم إدارة صلاحية المراجع حصرياً عبر جدول public.user_roles في Supabase وليس عبر الواجهة المحلية.');
  };

  const realTrustedRole = computeTrustedRole(user);
  const effectiveRole: UserRole =
    user && isAuthorizedAdmin(user.email) && (adminPreviewRole === 'user' || adminPreviewRole === 'reviewer')
      ? adminPreviewRole
      : realTrustedRole;

  useEffect(() => {
    logAuthDiag('auth_snapshot', {
      isLoadingAuth,
      isAuthenticated: !!user,
      userId: user?.id ?? null,
      role: effectiveRole
    });
  }, [effectiveRole, isLoadingAuth, user?.id]);

  return (
    <AuthContext.Provider
      value={{
        user,
        isAuthenticated: !!user,
        isLoadingAuth,
        role: effectiveRole,
        login,
        register,
        googleSignIn,
        resetPassword,
        logout,
        switchRole,
        allUsers: users,
        updateUserRole,
        adminEmail,
        setAdminEmail
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
