import { useState } from 'react';
import { useAuth } from '../lib/auth';
import { Image, View, StyleSheet, Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView } from 'react-native';
import { router } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as WebBrowser from 'expo-web-browser';
import { supabase, isConfigured, WEB_URL } from '../lib/supabase';
import { useI18n } from '../lib/i18n';
import { colors } from '../lib/theme';
import { Txt, Field, Button, ErrorBanner, Card } from '../components';

export default function Login() {
  const { t, toggleLang } = useI18n();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [authError, setAuthError] = useState('');
  const [loading, setLoading] = useState(false);
  const [code, setCode] = useState('');
  const { session, mfaPending, refreshAal, signOut } = useAuth();
  const [needsCode, setNeedsCode] = useState(false);
  const showCodeStep = needsCode || (session && mfaPending);

  const verifyCode = async () => {
    const clean = code.replace(/\D/g, '');
    if (clean.length !== 6) return Alert.alert(t('common.error'), t('mfa.enterCode'));
    setLoading(true);
    try {
      const { data, error } = await supabase.auth.mfa.listFactors();
      if (error) throw error;
      const factors = (data?.totp || []).filter((f) => f.status === 'verified');
      let ok = false;
      for (const f of factors) {
        const res = await supabase.auth.mfa.challengeAndVerify({ factorId: f.id, code: clean });
        if (!res.error) {
          ok = true;
          break;
        }
      }
      if (!ok) throw new Error(t('mfa.wrongCode'));
      await refreshAal();
      setNeedsCode(false);
      router.replace('/');
    } catch (e) {
      setCode('');
      Alert.alert(t('auth.failed'), e.message || t('mfa.wrongCode'));
    } finally {
      setLoading(false);
    }
  };

  const onSubmit = async () => {
    setAuthError('');
    if (!isConfigured || !supabase) {
      setAuthError(t('common.notConfigured'));
      return Alert.alert(t('common.error'), t('common.notConfigured'));
    }
    if (!email.trim() || !password) {
      setAuthError(t('common.required'));
      return Alert.alert(t('common.error'), t('common.required'));
    }
    setLoading(true);
    try {
      const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (error) {
        setAuthError(error.message);
        return Alert.alert(t('auth.failed'), error.message);
      }
      // Accounts with two-step verification must enter a code before the session is privileged.
      const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      setPassword('');
      if (aal?.nextLevel === 'aal2' && aal?.currentLevel !== 'aal2') setNeedsCode(true);
      else router.replace('/');
    } catch (e) {
      const msg = e?.message || t('auth.failed');
      setAuthError(msg);
      Alert.alert(t('auth.failed'), msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <View style={styles.top}>
          <Pressable onPress={toggleLang} style={styles.lang} hitSlop={8}>
            <Txt style={styles.langText}>{t('lang.toggle')}</Txt>
          </Pressable>
          <View style={styles.logo}>
            <Image source={require('../assets/icon.png')} style={styles.logoImg} accessibilityLabel={t('app.fullName')} />
          </View>
          <Txt style={styles.brand} center>{t('app.fullName')}</Txt>
          <Txt style={styles.tagline} center>{t('app.tagline')}</Txt>
        </View>
        {showCodeStep ? (
          <Card style={styles.card}>
            <Txt variant="title">{t('mfa.title')}</Txt>
            <Txt>{t('mfa.help')}</Txt>
            <Field
              label={t('mfa.code')}
              keyboardType="number-pad"
              autoComplete="one-time-code"
              textContentType="oneTimeCode"
              maxLength={6}
              value={code}
              onChangeText={(v) => setCode(v.replace(/\D/g, '').slice(0, 6))}
              onSubmitEditing={verifyCode}
              inputStyle={styles.code}
              autoFocus
            />
            <Button title={loading ? t('mfa.verifying') : t('mfa.verify')} loading={loading} onPress={verifyCode} />
            <Button
              variant="ghost"
              title={t('auth.signOut')}
              onPress={async () => {
                await signOut();
                setNeedsCode(false);
                setCode('');
              }}
            />
          </Card>
        ) : (
        <Card style={styles.card}>
          <Txt variant="title">{t('auth.welcome')}</Txt>
          {!isConfigured ? <ErrorBanner message={t('common.notConfigured')} /> : null}
          {authError ? <ErrorBanner message={authError} /> : null}
          <Field label={t('auth.email')} autoCapitalize="none" keyboardType="email-address" autoComplete="email" value={email} onChangeText={setEmail} />
          <Field
            label={t('auth.password')}
            secureTextEntry={!showPassword}
            autoComplete="password"
            value={password}
            onChangeText={setPassword}
            onSubmitEditing={onSubmit}
            right={
              <Pressable onPress={() => setShowPassword((v) => !v)} hitSlop={8} accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}>
                <Ionicons name={showPassword ? 'eye-off-outline' : 'eye-outline'} size={20} color={colors.muted} />
              </Pressable>
            }
          />
          <Button title={loading ? t('auth.signingIn') : t('auth.signIn')} loading={loading} onPress={onSubmit} />
          <Button variant="ghost" title={t('auth.forgot')} onPress={() => WebBrowser.openBrowserAsync(`${WEB_URL}/forgot-password`)} />
          <Button variant="ghost" title={t('auth.noAccount')} onPress={() => WebBrowser.openBrowserAsync(`${WEB_URL}/register`)} />
        </Card>
        )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.primaryDark },
  flex: { flex: 1 },
  scroll: { flexGrow: 1, justifyContent: 'center', paddingVertical: 24 },
  top: { alignItems: 'center', paddingHorizontal: 24, paddingBottom: 24, gap: 6 },
  lang: { position: 'absolute', top: 0, right: 16, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, borderWidth: 1, borderColor: colors.gold },
  langText: { color: colors.gold, fontWeight: '700' },
  logo: { width: 80, height: 80, borderRadius: 40, backgroundColor: colors.white, borderWidth: 2, borderColor: colors.gold, alignItems: 'center', justifyContent: 'center', marginTop: 32, overflow: 'hidden' },
  logoImg: { width: 74, height: 74, borderRadius: 37 },
  brand: { color: colors.white, fontSize: 22, fontWeight: '800' },
  tagline: { color: '#a7f3d0' },
  card: { marginHorizontal: 16, padding: 20, gap: 12 },
  code: { fontSize: 26, letterSpacing: 10, textAlign: 'center', fontWeight: '700' },
});
