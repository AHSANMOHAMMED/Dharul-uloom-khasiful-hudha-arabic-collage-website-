import { useMemo, useState } from 'react';
import { Linking, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { Ionicons } from '@expo/vector-icons';
import { supabase, must, WEB_URL } from '../../lib/supabase';
import { useAsync } from '../../lib/useAsync';
import { useI18n } from '../../lib/i18n';
import { useResponsive } from '../../lib/responsive';
import { fetchBookFromR2, isArabicToken, lookupArabicWordFull, r2BookJsonUrl } from '../../lib/r2Books';
import { colors, radius } from '../../lib/theme';
import { Screen, Card, Txt, Button, Row, Badge, EmptyState, Loading, ErrorBanner } from '../../components';

function tokenizePage(text) {
  return String(text || '').split(/(\s+)/);
}

function WordLookupContent({ word, lookupState, onClose, t }) {
  const { loading, error, data } = lookupState;
  const waseet = data?.waseet || [];
  const results = data?.results || [];

  return (
    <View style={styles.drawerBody}>
      <Row style={styles.drawerHeader}>
        <View style={styles.flex}>
          <Txt variant="label">Instant Word Lookup</Txt>
          <Text style={styles.selectedWord}>{word}</Text>
        </View>
        {onClose ? (
          <Pressable onPress={onClose} hitSlop={10} style={styles.closeBtn}>
            <Ionicons name="close" size={22} color={colors.text} />
          </Pressable>
        ) : null}
      </Row>

      {loading ? <Loading inline /> : null}
      {error ? <ErrorBanner message={error} /> : null}

      {!loading && !error ? (
        <ScrollView style={styles.drawerScroll} contentContainerStyle={{ gap: 10, paddingBottom: 16 }}>
          {waseet.map((entry, idx) => (
            <Card key={`w-${entry.id || idx}`} accent={colors.gold}>
              <Row style={styles.between}>
                <Text style={styles.arHead}>{entry.arabic_word}</Text>
                <Badge label="Al-Waseet / Dict" tone="warning" />
              </Row>
              <Txt variant="label">Tamil Meaning (தமிழ்)</Txt>
              <Txt style={styles.tamilText}>{entry.tamil_meaning || '—'}</Txt>
              {entry.arabic_definition ? (
                <View style={styles.defBlock}>
                  <Txt variant="label">{"Al-Mu'jam al-Waseet (المعجم الوسيط)"}</Txt>
                  <Text style={styles.arDef}>{entry.arabic_definition}</Text>
                </View>
              ) : null}
            </Card>
          ))}

          {results.map((r, idx) => (
            <Card key={`c-${r.id || idx}`} accent={colors.primary}>
              <Row style={styles.between}>
                <Text style={styles.arHead}>{r.arabic}</Text>
                <Badge label={r.verified ? (t('dict.verified') || 'Verified') : (t('dict.unverified') || 'AI')} tone={r.verified ? 'success' : 'info'} />
              </Row>
              <Txt variant="label">Tamil Meaning</Txt>
              <Txt style={styles.tamilText}>{r.tamil || '—'}</Txt>
              {r.root ? <Txt variant="small">Root: {r.root}</Txt> : null}
              {r.english ? <Txt variant="small">English: {r.english}</Txt> : null}
            </Card>
          ))}

          {!waseet.length && !results.length ? (
            <EmptyState message={t('dict.noMatch') || 'No dictionary match found for this word.'} icon="book-outline" />
          ) : null}
        </ScrollView>
      ) : null}
    </View>
  );
}

export default function BookReaderScreen() {
  const { id } = useLocalSearchParams();
  const bookId = id ? String(id) : '';
  const { t } = useI18n();
  const { isTablet } = useResponsive();

  const [pageNum, setPageNum] = useState(1);
  const [jumpInput, setJumpInput] = useState('');
  const [fontSize, setFontSize] = useState(21);
  const [selectedWord, setSelectedWord] = useState('');
  const [lookupState, setLookupState] = useState({ loading: false, error: null, data: null });

  const q = useAsync(async () => {
    const book = await must(
      supabase
        .from('books')
        .select('id, shamela_id, title_ar, title_en, author, language, year, pages, file_path, drive_file_id, drive_preview_url')
        .eq('id', bookId)
        .single(),
    );
    const r2Key = book?.shamela_id || book?.id;
    const r2Book = r2Key ? await fetchBookFromR2(r2Key) : null;
    return { book, r2Book };
  }, [bookId], { enabled: !!bookId });

  const book = q.data?.book;
  const r2Book = q.data?.r2Book;
  const totalPages = r2Book?.totalPages || 0;
  const currentPage = useMemo(() => {
    if (!r2Book?.pages?.length) return null;
    const idx = Math.max(1, Math.min(pageNum, totalPages));
    return r2Book.pages[idx - 1] || r2Book.pages.find((p) => p.page_index === idx) || r2Book.pages[0];
  }, [r2Book, pageNum, totalPages]);

  const tokens = useMemo(() => tokenizePage(currentPage?.content || ''), [currentPage?.content]);

  const onTapWord = async (rawToken) => {
    const cleaned = rawToken.trim();
    if (!isArabicToken(cleaned)) return;
    setSelectedWord(cleaned);
    setLookupState({ loading: true, error: null, data: null });
    try {
      const data = await lookupArabicWordFull(cleaned, currentPage?.content?.slice(0, 200) || '');
      setLookupState({ loading: false, error: null, data });
    } catch (e) {
      setLookupState({ loading: false, error: e?.message || 'Lookup failed', data: null });
    }
  };

  const openExternal = async () => {
    const fallbackUrl =
      book?.drive_preview_url ||
      (book?.file_path && /^https:\/\//i.test(book.file_path) ? book.file_path : null) ||
      r2BookJsonUrl(book?.shamela_id || book?.id) ||
      `${WEB_URL}/library/${bookId}`;
    try {
      await WebBrowser.openBrowserAsync(fallbackUrl);
    } catch {
      Linking.openURL(fallbackUrl);
    }
  };

  const jumpToPage = () => {
    const n = parseInt(jumpInput, 10);
    if (Number.isFinite(n) && n >= 1 && n <= totalPages) {
      setPageNum(n);
      setJumpInput('');
    }
  };

  return (
    <Screen loading={q.loading} error={q.error} onRefresh={q.refresh} refreshing={q.refreshing}>
      <Stack.Screen options={{ title: book?.title_ar || book?.title_en || 'Book Reader' }} />

      {book ? (
        <Card accent={colors.gold}>
          <Txt variant="h2" style={styles.arTitle}>{book.title_ar || book.title_en}</Txt>
          {book.author ? <Txt variant="muted">{book.author}</Txt> : null}
          <Row style={styles.toolbar}>
            <Row style={{ gap: 6 }}>
              <Button small variant="outline" title="A-" onPress={() => setFontSize((s) => Math.max(15, s - 2))} />
              <Button small variant="outline" title="A+" onPress={() => setFontSize((s) => Math.min(34, s + 2))} />
            </Row>
            <Button small variant="muted" icon="open-outline" title="Web / PDF" onPress={openExternal} />
          </Row>
        </Card>
      ) : null}

      {r2Book && currentPage ? (
        <View style={[styles.readerLayout, isTablet && styles.readerLayoutTablet]}>
          <View style={isTablet && selectedWord ? styles.readerPaneTablet : styles.flex}>
            <Card>
              <Row style={styles.pageBar}>
                <Button
                  small
                  icon="chevron-back"
                  title="Prev"
                  disabled={pageNum <= 1}
                  onPress={() => setPageNum((p) => Math.max(1, p - 1))}
                />
                <Txt variant="strong">
                  Page {pageNum} / {totalPages}
                  {currentPage.part ? ` · Juz ${currentPage.part}` : ''}
                </Txt>
                <Button
                  small
                  icon="chevron-forward"
                  title="Next"
                  disabled={pageNum >= totalPages}
                  onPress={() => setPageNum((p) => Math.min(totalPages, p + 1))}
                />
              </Row>

              <Row style={styles.jumpRow}>
                <TextInput
                  style={styles.jumpInput}
                  value={jumpInput}
                  onChangeText={setJumpInput}
                  keyboardType="number-pad"
                  placeholder="Jump to page…"
                  onSubmitEditing={jumpToPage}
                />
                <Button small variant="outline" title="Go" onPress={jumpToPage} />
              </Row>

              <Txt variant="small" style={{ marginBottom: 6 }}>
                {"Tap any Arabic word below for instant Tamil & Al-Mu'jam al-Waseet meaning."}
              </Txt>

              <Text style={[styles.pageText, { fontSize, lineHeight: fontSize * 1.85 }]}>
                {tokens.map((tok, i) => {
                  if (!isArabicToken(tok)) return tok;
                  const active = selectedWord === tok.trim();
                  return (
                    <Text
                      key={`${i}-${tok}`}
                      onPress={() => onTapWord(tok)}
                      style={active ? styles.activeWord : styles.tappableWord}
                    >
                      {tok}
                    </Text>
                  );
                })}
              </Text>
            </Card>
          </View>

          {isTablet && selectedWord ? (
            <View style={styles.sidePanelTablet}>
              <Card accent={colors.primary}>
                <WordLookupContent
                  word={selectedWord}
                  lookupState={lookupState}
                  onClose={() => setSelectedWord('')}
                  t={t}
                />
              </Card>
            </View>
          ) : null}
        </View>
      ) : book ? (
        <Card>
          <EmptyState
            message="This book is hosted externally (Drive/PDF) rather than Shamela R2 text."
            icon="document-text-outline"
          />
          <Button title="Open External Reader / PDF" icon="open-outline" onPress={openExternal} />
        </Card>
      ) : null}

      {!isTablet ? (
        <Modal
          visible={Boolean(selectedWord)}
          transparent
          animationType="slide"
          onRequestClose={() => setSelectedWord('')}
        >
          <View style={styles.modalBackdrop}>
            <View style={styles.modalSheet}>
              <WordLookupContent
                word={selectedWord}
                lookupState={lookupState}
                onClose={() => setSelectedWord('')}
                t={t}
              />
            </View>
          </View>
        </Modal>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  between: { justifyContent: 'space-between', alignItems: 'center' },
  arTitle: { writingDirection: 'rtl', textAlign: 'right' },
  toolbar: { justifyContent: 'space-between', alignItems: 'center', marginTop: 8 },
  pageBar: { justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  jumpRow: { gap: 8, alignItems: 'center', marginBottom: 8 },
  jumpInput: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: 10,
    paddingVertical: 6,
    backgroundColor: colors.bg,
  },
  pageText: {
    writingDirection: 'rtl',
    textAlign: 'right',
    color: colors.text,
  },
  tappableWord: {
    color: colors.text,
  },
  activeWord: {
    backgroundColor: colors.goldLight,
    color: colors.primaryDark,
    fontWeight: '700',
  },
  readerLayout: { gap: 12 },
  readerLayoutTablet: { flexDirection: 'row', alignItems: 'flex-start' },
  readerPaneTablet: { flex: 1.5 },
  sidePanelTablet: { flex: 1 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: colors.bg,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 16,
    maxHeight: '78%',
  },
  drawerBody: { gap: 10 },
  drawerHeader: { justifyContent: 'space-between', alignItems: 'center' },
  drawerScroll: { maxHeight: 460 },
  selectedWord: { fontSize: 28, fontWeight: '700', color: colors.primaryDark, writingDirection: 'rtl', textAlign: 'right' },
  closeBtn: { padding: 6 },
  arHead: { fontSize: 22, fontWeight: '700', color: colors.primaryDark, writingDirection: 'rtl' },
  tamilText: { fontSize: 18, fontWeight: '700', color: colors.primary },
  defBlock: { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 6, gap: 4 },
  arDef: { fontSize: 16, lineHeight: 26, color: colors.text, writingDirection: 'rtl', textAlign: 'right' },
});
