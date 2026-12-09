import { ScrollView, RefreshControl, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors, space } from '../lib/theme';
import { useResponsive } from '../lib/responsive';
import Loading from './Loading';
import ErrorBanner from './ErrorBanner';

/**
 * Standard page container: light background, padding, pull-to-refresh,
 * optional loading / error states, and responsive tablet max-width centering.
 */
export default function Screen({
  children,
  onRefresh,
  refreshing = false,
  loading = false,
  error = null,
  onRetry,
  scroll = true,
  contentStyle,
  footer,
}) {
  const { contentMaxWidth } = useResponsive();
  if (loading) return <Loading />;
  const maxWrap = contentMaxWidth ? { width: '100%', maxWidth: contentMaxWidth, alignSelf: 'center' } : null;
  const body = (
    <View style={[styles.inner, maxWrap]}>
      {error ? <ErrorBanner message={error} onRetry={onRetry || onRefresh} /> : null}
      {children}
    </View>
  );
  if (!scroll) {
    return <SafeAreaView edges={['top', 'bottom']} style={[styles.wrap, styles.content, contentStyle]}>{body}</SafeAreaView>;
  }
  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.wrap}>
      <ScrollView
        contentContainerStyle={[styles.content, contentStyle]}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          onRefresh ? (
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} colors={[colors.primary]} />
          ) : undefined
        }
      >
        {body}
      </ScrollView>
      {footer}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: colors.bg },
  content: { paddingHorizontal: space.lg, paddingTop: space.lg, paddingBottom: 40 },
  inner: { gap: space.md },
});
