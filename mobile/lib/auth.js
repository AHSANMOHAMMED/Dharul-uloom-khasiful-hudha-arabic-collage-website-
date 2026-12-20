import { createContext, createElement, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { supabase, isConfigured } from './supabase';
import { getCaps, isFeatureOn } from './roles';
import { unregisterPush } from './push';

const PROFILE_COLUMNS =
  'id, email, full_name, phone, role, account_type, is_approved, can_assign_tasks, index_number, class_number, assigned_tutor_role, extra_roles, org_id, preferred_locale, notify_sms, notify_whatsapp, notify_email, notify_push, notify_broadcast_channels, notify_purpose_fees, notify_purpose_attendance, notify_purpose_results, notify_purpose_marketing';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  const [dutyCodes, setDutyCodes] = useState([]);
  const [features, setFeatures] = useState({});
  const [loading, setLoading] = useState(isConfigured);
  const [profileError, setProfileError] = useState(null);
  const profileIdRef = useRef(null);
  // Two-step verification: the session owes a code when nextLevel is aal2.
  const [aal, setAal] = useState({ currentLevel: 'aal1', nextLevel: 'aal1' });

  const loadAal = useCallback(async () => {
    if (!supabase) return;
    const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (!error && data) setAal({ currentLevel: data.currentLevel, nextLevel: data.nextLevel });
  }, []);

  const loadProfile = useCallback(async (userId) => {
    if (!supabase || !userId) {
      setProfile(null);
      return null;
    }
    const { data, error } = await supabase.from('profiles').select(PROFILE_COLUMNS).eq('id', userId).maybeSingle();
    if (error) setProfileError(error.message);
    else setProfileError(null);
    setProfile(data || null);
    profileIdRef.current = data?.id || null;
    if (data?.is_approved && (data.account_type === 'tutor' || data.account_type === 'staff')) {
      const { data: dutyRows } = await supabase
        .from('duty_assignments')
        .select('duty:duty_roles(code)')
        .eq('assignee_id', userId)
        .eq('status', 'active');
      setDutyCodes((dutyRows || []).map((d) => d.duty?.code).filter(Boolean));
    } else {
      setDutyCodes([]);
    }
    try {
      const { data: featData, error: featErr } = await supabase.rpc('my_features');
      if (!featErr && featData && typeof featData === 'object') setFeatures(featData);
      else setFeatures({});
    } catch {
      setFeatures({});
    }
    return data || null;
  }, []);

  useEffect(() => {
    if (!supabase) return undefined;
    let active = true;
    let profileChannel = null;
    const subscribeProfile = (userId) => {
      if (!userId) return;
      if (profileChannel) supabase.removeChannel(profileChannel);
      profileChannel = supabase.channel(`mobile-profile:${userId}`)
        .on('postgres_changes', {
          event: 'UPDATE',
          schema: 'public',
          table: 'profiles',
          filter: `id=eq.${userId}`,
        }, () => {
          if (active) loadProfile(userId);
        })
        .subscribe();
    };
    supabase.auth.getSession().then(async ({ data }) => {
      if (!active) return;
      setSession(data.session);
      if (data.session?.user) {
        await Promise.all([loadProfile(data.session.user.id), loadAal()]);
        if (active) subscribeProfile(data.session.user.id);
      }
      if (active) setLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      setSession(s);
      if (event === 'SIGNED_OUT' || !s) {
        if (profileChannel) supabase.removeChannel(profileChannel);
        profileChannel = null;
        setAal({ currentLevel: 'aal1', nextLevel: 'aal1' });
        setProfile(null);
        setDutyCodes([]);
        setFeatures({});
        profileIdRef.current = null;
        return;
      }
      if (event === 'MFA_CHALLENGE_VERIFIED' || event === 'TOKEN_REFRESHED') {
        setTimeout(() => {
          loadAal();
          if (event === 'MFA_CHALLENGE_VERIFIED') loadProfile(s.user.id);
        }, 0);
        return;
      }
      if (event === 'SIGNED_IN' || event === 'USER_UPDATED') {
        subscribeProfile(s.user.id);
        // Defer DB calls out of the auth callback (supabase-js recommendation).
        // Only show the global loader when the user actually changed; a
        // re-emitted SIGNED_IN for the same user refreshes silently.
        const sameUser = profileIdRef.current === s.user.id;
        setTimeout(() => {
          if (!sameUser) setLoading(true);
          Promise.all([loadProfile(s.user.id), loadAal()]).finally(() => setLoading(false));
        }, 0);
      }
    });
    return () => {
      active = false;
      if (profileChannel) supabase.removeChannel(profileChannel);
      sub?.subscription?.unsubscribe();
    };
  }, [loadProfile, loadAal]);

  const value = useMemo(
    () => ({
      session,
      user: session?.user || null,
      profile,
      profileError,
      loading,
      dutyCodes,
      features,
      isFeatureEnabled: (key) => isFeatureOn(features, key),
      caps: getCaps(profile, dutyCodes),
      aal,
      mfaPending: Boolean(session) && aal.nextLevel === 'aal2' && aal.currentLevel !== 'aal2',
      refreshAal: loadAal,
      refreshProfile: () => loadProfile(session?.user?.id),
      signOut: async () => {
        if (supabase) {
          // Stop this device receiving the previous user's pushes (needs the session).
          await unregisterPush();
          // Always drop the on-device session (works offline), then best-effort
          // revoke refresh tokens server-side.
          try {
            await supabase.auth.signOut({ scope: 'global' });
          } catch {
            /* network failure: fall through to local sign-out */
          }
          await supabase.auth.signOut({ scope: 'local' });
        }
        setProfile(null);
        setDutyCodes([]);
        setFeatures({});
        setSession(null);
      },
    }),
    [session, profile, profileError, loading, loadProfile, aal, loadAal, dutyCodes, features],
  );

  return createElement(AuthContext.Provider, { value }, children);
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
