import { View, Pressable, StyleSheet } from 'react-native';
import { radius, space, useTheme } from '../lib/theme';

export default function Card({ children, style, onPress, accent }) {
  const { colors } = useTheme();
  const content = [
    styles.card,
    { backgroundColor: colors.card, borderColor: colors.border },
    accent ? { borderTopWidth: 3, borderTopColor: accent } : null,
    style,
  ];
  if (onPress) {
    return (
      <Pressable onPress={onPress} style={({ pressed }) => [content, pressed && styles.pressed]}>
        {children}
      </Pressable>
    );
  }
  return <View style={content}>{children}</View>;
}

const styles = StyleSheet.create({
  card: {
    borderRadius: radius.lg,
    borderWidth: 1,
    padding: space.lg,
    gap: space.sm,
  },
  pressed: { opacity: 0.85 },
});
