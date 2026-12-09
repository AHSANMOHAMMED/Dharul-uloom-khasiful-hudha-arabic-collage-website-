import { useState } from 'react';
import { Linking, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { Redirect, router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { supabase, must, WEB_URL } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { useAsync } from '../lib/useAsync';
import { useI18n } from '../lib/i18n';
import { useResponsive } from '../lib/responsive';
import { colors, radius } from '../lib/theme';
import { Screen, Card, Txt, EmptyState, Row, Button, Chips, Badge } from '../components';
import { cleanTerm } from '../lib/finance';

const LANG_FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'ar', label: 'العربية' },
  { value: 'en', label: 'English' },
  { value: 'ta', label: 'தமிழ்' },
];

export default function LibraryScreen() {
  const { t } = useI18n();
  const { profile } = useAuth();
  const { isTablet } = useResponsive();
  const [qText, setQText] = useState('');
  const [query, setQuery] = useState('');
  const [langFilter, setLangFilter] = useState('all');

  // Parents are intentionally gated off the digital library.
  const blocked = profile?.account_type === 'parent';

  const q = useAsync(async () => {
    const pLang = langFilter === 'all' ? null : langFilter;
    if (!query.trim() && !pLang) {
      const { data, error } = await supabase
        .from('books')
        .select('id, shamela_id, title_ar, title_en, author, categories, language, year, pages, file_path, drive_file_id, drive_preview_url, cover_image, is_public')
        .eq('is_public', true)
        .order('title_ar')
        .limit(48);
      if (error) throw error;
      return data || [];
    }
    try {
      return await must(
        supabase.rpc('search_books', {
          q: query.trim(),
          p_language: pLang,
          p_category: null,
          p_author: null,
          p_limit: 48,
          p_offset: 0,
        }),
      );
    } catch {
      let req = supabase
        .from('books')
        .select('id, shamela_id, title_ar, title_en, author, categories, language, year, pages, file_path, drive_file_id, drive_preview_url')
        .limit(48);
      if (pLang) req = req.eq('language', pLang);
      if (query.trim()) {
        const clean = cleanTerm(query);
        req = req.or(`title_ar.ilike.%${clean}%,title_en.ilike.%${clean}%,author.ilike.%${clean}%`);
      }
      const { data, error } = await req;
      if (error) throw error;
      return data || [];
    }
  }, [query, langFilter]);

  if (!profile) return null;
  if (blocked) return <Redirect href="/" />;

  const rows = q.data || [];

  return (
    <Screen loading={q.loading} error={q.error} onRefresh={q.refresh} refreshing={q.refreshing}>
      <Row style={styles.headerRow}>
        <View style={styles.flex}>
          <Txt variant="title">{t('nav.library') || 'Maktabah'}</Txt>
          <Txt variant="muted">
            {"Shamela digital library, R2 reader & instant Arabic-to-Tamil / Al-Mu'jam al-Waseet lookup."}
          </Txt>
        </View>
        <Button
          title={t('dict.title') || 'Dictionary'}
          icon="language-outline"
          small
          variant="gold"
          onPress={() => router.push('/dictionary')}
        />
      </Row>

      <Card>
        <View style={styles.searchBox}>
          <Ionicons name="search-outline" size={18} color={colors.muted} />
          <TextInput
            style={styles.searchInput}
            value={qText}
            onChangeText={setQText}
            placeholder="Search Arabic / English title or author…"
            placeholderTextColor={colors.muted}
            returnKeyType="search"
            onSubmitEditing={() => setQuery(qText.trim())}
          />
          {qText ? (
            <Pressable onPress={() => { setQText(''); setQuery(''); }} hitSlop={8}>
              <Ionicons name="close-circle" size={18} color={colors.muted} />
            </Pressable>
          ) : null}
        </View>
        <Chips options={LANG_FILTERS} value={langFilter} onChange={setLangFilter} />
        <Row style={{ gap: 8 }}>
          <Button title={t('common.search') || 'Search'} icon="search-outline" small onPress={() => setQuery(qText.trim())} />
          <Button title="Web Maktaba" icon="open-outline" small variant="outline" onPress={() => Linking.openURL(`${WEB_URL}/library`)} />
        </Row>
      </Card>

      {!rows.length ? <EmptyState message={t('common.none')} icon="library-outline" /> : null}

      <View style={[styles.grid, isTablet && styles.gridTablet]}>
        {rows.map((b) => (
          <View key={b.id} style={isTablet ? styles.tabletItem : styles.phoneItem}>
            <Card accent={b.shamela_id ? colors.gold : colors.primary}>
              <Row style={styles.between}>
                <View style={styles.flex}>
                  <Txt variant="strong" style={styles.arTitle}>{b.title_ar || b.title_en || 'Untitled'}</Txt>
                  {b.title_en && b.title_ar ? <Txt variant="muted">{b.title_en}</Txt> : null}
                  {b.author ? <Txt variant="small">{b.author}</Txt> : null}
                </View>
                <Badge label={(b.language || 'ar').toUpperCase()} tone={b.shamela_id ? 'warning' : 'info'} />
              </Row>
              <Row style={styles.metaRow}>
                <Txt variant="small">
                  {[b.year, b.pages ? `${b.pages} pp` : null, b.shamela_id ? `Shamela #${b.shamela_id}` : null].filter(Boolean).join(' · ') || 'Digital Edition'}
                </Txt>
              </Row>
              <Row style={{ gap: 8, marginTop: 4 }}>
                <Button
                  title="Read in App"
                  icon="book-outline"
                  small
                  style={styles.flex}
                  onPress={() => router.push(`/library/${b.id}`)}
                />
              </Row>
            </Card>
          </View>
        ))}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  headerRow: { justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 },
  flex: { flex: 1, gap: 2 },
  between: { justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: colors.bg,
  },
  searchInput: { flex: 1, fontSize: 15, color: colors.text },
  grid: { gap: 12 },
  gridTablet: { flexDirection: 'row', flexWrap: 'wrap' },
  phoneItem: { width: '100%' },
  tabletItem: { width: '48.8%' },
  arTitle: { fontSize: 17, color: colors.primaryDark },
  metaRow: { justifyContent: 'space-between', alignItems: 'center' },
});
