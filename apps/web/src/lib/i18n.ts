import { useEffect } from 'react';
import { useUi } from '@/stores/ui';

/**
 * Minimal i18n: the English text is the key, TR holds the Turkish translation.
 * A missing key falls back to English, so pages can be translated one string at a time.
 * shortcut: no plurals/interpolation helpers; switch to i18next if those are needed.
 */
const TR: Record<string, string> = {
  // navigation
  Dashboard: 'Panel',
  Build: 'Test et',
  Run: 'Çalıştır',
  Analyze: 'Analiz et',
  Manage: 'Yönet',
  Projects: 'Projeler',
  'Playwright Tests': 'Playwright Testleri',
  'Postman Collections': 'Postman Koleksiyonları',
  'Swagger / OpenAPI': 'Swagger / OpenAPI',
  'AI Test Studio': 'AI Test Stüdyosu',
  Performance: 'Performans',
  Recorder: 'Kaydedici',
  'Test Data': 'Test Verisi',
  'Test Suites': 'Test Takımları',
  Environments: 'Ortamlar',
  'Live Executions': 'Canlı Çalıştırmalar',
  'Execution History': 'Çalıştırma Geçmişi',
  'Scheduled Tests': 'Zamanlanmış Testler',
  'Queue Monitor': 'Kuyruk İzleme',
  Reports: 'Raporlar',
  Analytics: 'Analitik',
  Users: 'Kullanıcılar',
  'Roles & Permissions': 'Roller ve Yetkiler',
  Workers: 'Worker’lar',
  'Audit Logs': 'Denetim Kayıtları',
  Settings: 'Ayarlar',
  // shell
  'Main navigation': 'Ana menü',
  'Open menu': 'Menüyü aç',
  'Close menu': 'Menüyü kapat',
  'Select project': 'Proje seç',
  'No project': 'Proje yok',
  current: 'seçili',
  'Manage projects…': 'Projeleri yönet…',
  Collapse: 'Daralt',
  'Expand sidebar': 'Menüyü genişlet',
  'Collapse sidebar': 'Menüyü daralt',
  'Skip to content': 'İçeriğe geç',
  'Search…': 'Ara…',
  'Quick Run': 'Hızlı Çalıştır',
  'Quick run (R)': 'Hızlı çalıştır (R)',
  Notifications: 'Bildirimler',
  'Mark all read': 'Tümünü okundu say',
  Preferences: 'Tercihler',
  'No notifications': 'Bildirim yok',
  Open: 'Aç',
  'Toggle theme': 'Temayı değiştir',
  'Profile & sessions': 'Profil ve oturumlar',
  'Log out': 'Çıkış yap',
  Language: 'Dil',
  Execution: 'Çalıştırma',
  Details: 'Detay',
  New: 'Yeni',
  Compare: 'Karşılaştır',
  Profile: 'Profil',
  'Page not found.': 'Sayfa bulunamadı.',
  'You do not have permission to view this page.': 'Bu sayfayı görüntüleme yetkiniz yok.',
  // common states
  Loading: 'Yükleniyor',
  'Not found': 'Bulunamadı',
  'You do not have access to this': 'Buna erişim yetkiniz yok',
  'Could not load data': 'Veri yüklenemedi',
  Retry: 'Tekrar dene',
  Confirm: 'Onayla',
  Cancel: 'Vazgeç',
  Delete: 'Sil',
  'Type {0} to confirm': 'Onaylamak için {0} yazın',
  'Select a project first': 'Önce bir proje seçin',
  'Pick a project from the sidebar, or create your first one.': 'Menüden bir proje seçin ya da ilk projenizi oluşturun.',
  'Go to projects': 'Projelere git',
  // onboarding
  'Get started with TestHub': 'TestHub’a başlayın',
  'Four steps to your first test run.': 'İlk test çalıştırmanıza dört adım.',
  'Create a project': 'Proje oluştur',
  'Upload tests': 'Test yükle',
  'Add an environment': 'Ortam ekle',
  'Run your first test': 'İlk testini çalıştır',
  Start: 'Başla',
  Done: 'Tamam',
  Dismiss: 'Gizle',
  // empty states
  'No API specifications yet': 'Henüz API spesifikasyonu yok',
  'Import a Swagger or OpenAPI spec to generate API tests.': 'API testleri üretmek için bir Swagger veya OpenAPI spesifikasyonu içe aktarın.',
  'Import specification': 'Spesifikasyon içe aktar',
  'No performance tests yet': 'Henüz performans testi yok',
  'Build a k6 load test from scratch or from an API collection.': 'Sıfırdan veya bir API koleksiyonundan k6 yük testi oluşturun.',
  'New performance test': 'Yeni performans testi',
  'No recordings yet': 'Henüz kayıt yok',
  'Record a browser session above to generate a Playwright test.': 'Playwright testi üretmek için yukarıdan bir tarayıcı oturumu kaydedin.',
  'Delete specification?': 'Spesifikasyon silinsin mi?',
  'Delete test case?': 'Test case silinsin mi?',
  'Delete {0}?': '{0} silinsin mi?',
  '{0} and its {1} tests will be deleted. This cannot be undone.': '{0} ve {1} testi silinecek. Bu işlem geri alınamaz.',
  '{0} will be deleted. This cannot be undone.': '{0} silinecek. Bu işlem geri alınamaz.',
};

export type Lang = 'en' | 'tr';

/** Translate `key` and fill `{0}`, `{1}`… with `args`. */
export function translate(lang: Lang, key: string, ...args: (string | number)[]) {
  const text = (lang === 'tr' && TR[key]) || key;
  return args.length ? text.replace(/\{(\d+)\}/g, (_, i: string) => String(args[Number(i)] ?? '')) : text;
}

export function useT() {
  const lang = useUi((s) => s.lang);
  return (key: string, ...args: (string | number)[]) => translate(lang, key, ...args);
}

/** Keeps <html lang> in step with the chosen language. */
export function useDocumentLang() {
  const lang = useUi((s) => s.lang);
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
}
