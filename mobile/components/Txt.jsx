import { Text, StyleSheet } from 'react-native';
import { useI18n } from '../lib/i18n';
import { useTheme } from '../lib/theme';

// Text that follows the selected language direction and theme.
export default function Txt({ style, variant = 'body', center, children, ...rest }) {
  const { textAlign } = useI18n();
  const { colors, isDark } = useTheme();
  const headingColor = isDark ? colors.text : colors.primaryDark;
  const variantColors = {
    body: { color: colors.text },
    title: { color: headingColor },
    h2: { color: headingColor },
    label: { color: colors.muted },
    strong: { color: colors.text },
    muted: { color: colors.muted },
    small: { color: colors.muted },
  };
  return (
    <Text style={[styles.base, styles[variant], variantColors[variant], center ? styles.center : textAlign, style]} {...rest}>
      {children}
    </Text>
  );
}

const styles = StyleSheet.create({
  base: { fontSize: 15 },
  body: {},
  title: { fontSize: 20, fontWeight: '700' },
  h2: { fontSize: 17, fontWeight: '700' },
  label: { fontSize: 13, fontWeight: '600' },
  strong: { fontWeight: '700' },
  muted: { fontSize: 13 },
  small: { fontSize: 12 },
  center: { textAlign: 'center' },
});
