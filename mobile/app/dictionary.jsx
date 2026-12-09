import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useI18n } from '../lib/i18n';
import { lookupArabicWordFull } from '../lib/r2Books';
import { colors } from '../lib/theme';
import { Screen, Card, Txt, Button, Field, Badge, EmptyState, ErrorBanner, KeyValue, SectionHeader, Row } from '../components';

const ARABIC = /^[\u0600-\u06FF\u0750-\u077F\s]{1,40}$/;

function WaseetEntry({ entry }) {
  return (
    <Card accent={colors.gold}>
      <Row style={styles.between}>
        <Text style={[styles.arabic, styles.arabicBig]}>{entry.arabic_word}</Text>
        <Badge label="Al-Mu'jam al-Waseet" tone="warning" />
      </Row>
      <Txt variant="label">Tamil Meaning (தமிழ்)</Txt>
      <Txt style={[styles.tamil, styles.tamilBig]}>{entry.tamil_meaning || '—'}</Txt>
      {entry.arabic_definition ? (
        <View style={styles.example}>
          <Txt variant="label">Arabic Definition (المعجم الوسيط)</Txt>
          <Text style={styles.arabicDef}>{entry.arabic_definition}</Text>
        </View>
      ) : null}
    </Card>
  );
}

function Entry({ r, primary, t }) {
  const isAi = r.source === 'ai' || r.match === 'ai';
  const verified = !!r.verified && !isAi;
  return (
    <Card accent={primary ? colors.primary : undefined}>
      <Row style={styles.between}>
        <Txt style={[styles.arabic, primary && styles.arabicBig]}>{r.arabic}</Txt>
        <Badge label={verified ? t('dict.verified') : t('dict.unverified')} tone={verified ? 'success' : 'warning'} />
      </Row>
      <Txt variant="label">{t('dict.tamil')}</Txt>
      <Txt style={[styles.tamil, primary && styles.tamilBig]}>{r.tamil || '—'}</Txt>
      {r.root ? <KeyValue label={t('dict.root')} value={<Txt style={styles.arabicInline}>{r.root}</Txt>} /> : null}
      {r.part_of_speech ? <KeyValue label={t('dict.pos')} value={t(`pos.${r.part_of_speech}`)} /> : null}
      {r.english ? <KeyValue label={t('dict.english')} value={r.english} /> : null}
      {r.example_ar || r.example_ta ? (
        <View style={styles.example}>
          <Txt variant="label">{t('dict.example')}</Txt>
          {r.example_ar ? <Txt style={styles.arabicInline}>{r.example_ar}</Txt> : null}
          {r.example_ta ? <Txt variant="muted">{r.example_ta}</Txt> : null}
        </View>
      ) : null}
      {r.match && r.match !== 'exact' && r.match !== 'ai' ? <Txt variant="small">{t(`dict.match.${r.match}`)}</Txt> : null}
    </Card>
  );
}

/** Arabic word -> Sri Lankan Tamil + Al-Mu'jam al-Waseet meaning. */
export default function Dictionary() {
  const { t } = useI18n();
  const [word, setWord] = useState('');
  const [context, setContext] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);

  const search = async () => {
    const w = word.trim();
    if (!w) return;
    if (!ARABIC.test(w)) {
      setError(t('dict.arabicOnly'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      setResult(await lookupArabicWordFull(w, context.trim().slice(0, 400)));
    } catch (e) {
      setError(e?.message || t('common.error'));
      setResult(null);
    } finally {
      setBusy(false);
    }
  };

  const waseet = result?.waseet || [];
  const rows = result?.results || [];
  const aiUsed = result?.from === 'ai' || result?.unverified;

  return (
    <Screen>
      <Card>
        <Field
          label={t('dict.word')}
          placeholder={t('dict.wordPlaceholder')}
          value={word}
          onChangeText={setWord}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          onSubmitEditing={search}
          inputStyle={styles.rtlInput}
        />
        <Field
          label={t('dict.context')}
          placeholder={t('dict.contextPlaceholder')}
          value={context}
          onChangeText={setContext}
          multiline
          inputStyle={[styles.rtlInput, styles.contextInput]}
        />
        <Button title={busy ? t('dict.searching') : t('dict.search')} icon="search-outline" loading={busy} onPress={search} disabled={!word.trim()} />
      </Card>

      {error ? <ErrorBanner message={error} /> : null}

      {result ? (
        <>
          <SectionHeader title={t('dict.meaning')} />
          {aiUsed ? <Txt variant="small">{t('dict.aiNote')}</Txt> : null}
          {result.fallback ? <Txt variant="small">{t('dict.offlineNote')}</Txt> : null}
          {!waseet.length && !rows.length ? (
            <EmptyState message={result.note ? `${t('dict.noMatch')} (${result.note})` : t('dict.noMatch')} icon="book-outline" />
          ) : null}
          {waseet.map((w, i) => (
            <WaseetEntry key={`w-${w.id || i}`} entry={w} />
          ))}
          {rows.map((r, i) => (
            <Entry key={`c-${r.id || r.arabic}-${i}`} r={r} primary={i === 0 && !waseet.length} t={t} />
          ))}
        </>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  between: { justifyContent: 'space-between', alignItems: 'center' },
  rtlInput: { textAlign: 'right', writingDirection: 'rtl', fontSize: 20 },
  contextInput: { fontSize: 16, minHeight: 70 },
  arabic: { fontSize: 22, fontWeight: '700', color: colors.primaryDark, writingDirection: 'rtl', textAlign: 'right', flex: 1 },
  arabicBig: { fontSize: 30 },
  arabicInline: { writingDirection: 'rtl', textAlign: 'right', fontSize: 17 },
  arabicDef: { writingDirection: 'rtl', textAlign: 'right', fontSize: 16, lineHeight: 26, color: colors.text },
  tamil: { fontSize: 17, fontWeight: '700', color: colors.text },
  tamilBig: { fontSize: 22, color: colors.primary },
  example: { gap: 4, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 6 },
});
