import { View, TextInput, StyleSheet } from 'react-native';
import { radius, useTheme } from '../lib/theme';
import { useI18n } from '../lib/i18n';
import Txt from './Txt';

export default function Field({ label, hint, multiline, style, inputStyle, right, ...props }) {
  const { textAlign } = useI18n();
  const { colors } = useTheme();
  return (
    <View style={[styles.wrap, style]}>
      {label ? <Txt variant="label">{label}</Txt> : null}
      <View style={styles.inputWrap}>
        <TextInput
          accessibilityLabel={props.accessibilityLabel || label || props.placeholder}
          placeholderTextColor="#94a3b8"
          style={[
            styles.input,
            { backgroundColor: colors.card, borderColor: colors.border, color: colors.text },
            textAlign,
            multiline && styles.multi,
            right && { paddingRight: 42 },
            inputStyle,
          ]}
          multiline={multiline}
          textAlignVertical={multiline ? 'top' : 'center'}
          {...props}
        />
        {right ? <View style={styles.rightSlot}>{right}</View> : null}
      </View>
      {hint ? <Txt variant="small">{hint}</Txt> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 6 },
  inputWrap: { position: 'relative', justifyContent: 'center' },
  input: {
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontSize: 15,
  },
  rightSlot: { position: 'absolute', right: 10 },
  multi: { minHeight: 110 },
});
