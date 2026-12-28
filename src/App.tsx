import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  LayoutDashboard,
  Landmark,
  History,
  CandlestickChart,
  BookOpen,
  NotebookPen,
  BarChart3,
  Sparkles,
  CalendarDays,
  FileSpreadsheet,
  Settings,
  RefreshCw,
  HelpCircle,
  LogOut,
  Menu,
  X,
  Sun,
  Moon,
  Search,
} from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import {
  DEFAULT_SETTINGS,
  type BootstrapPayload,
  type CalendarEventMarker,
  type ClosedTrade,
  type DailyJournalEntry,
  type FilterState,
  type PeriodicReview,
  type TradeJournalEntry,
  type UserSettings,
} from './shared/types.ts';
import { buildClosedTrades } from './shared/mt5Engine.ts';
import { computePerformanceMetrics } from './shared/metricsEngine.ts';
import { getIsoDayInZone } from './shared/timeUtils.ts';
import { dataFreshness } from './shared/insights.ts';
import {
  api,
  setAuthToken,
  setUnauthorizedHandler,
  type AuthStatusResponse,
} from './lib/api.ts';
import { AuthGate } from './components/AuthGate.tsx';
import { forgetInitialEmailAuthLink, initialEmailAuthLink, PasswordRecoveryFlow, readEmailAuthLink } from './components/PasswordRecoveryFlow.tsx';
import { VerifyEmailFlow, VerifyEmailPrompt } from './components/VerifyEmailFlow.tsx';
import { EMPTY_FILTERS } from './components/FilterBar.tsx';
import { TradeDetailDrawer } from './components/TradeDetailDrawer.tsx';
import { ReflectionPrompt } from './components/ReflectionPrompt.tsx';
import { SyncStatusBanner } from './components/SyncStatusBanner.tsx';
import { pendingTrades, recentUnanswered } from './shared/reflection.ts';
import type { ReflectionValues } from './shared/reflection.ts';
import { getLastWake, subscribeWake } from './lib/api.ts';
import { OnboardingModal } from './components/OnboardingModal.tsx';
import { CommandPalette, type PaletteItem } from './components/CommandPalette.tsx';
import { todayIso } from './shared/dateUtils.ts';
import { BrandMark } from './components/fx/BrandMark.tsx';
import { PageSkeleton } from './components/fx/Skeletons.tsx';
import { PageTransition } from './components/fx/motionKit.tsx';

const DashboardView = lazy(() => import('./views/DashboardView.tsx').then((m) => ({ default: m.DashboardView })));
const AccountsView = lazy(() => import('./views/AccountsView.tsx').then((m) => ({ default: m.AccountsView })));
const TradeHistoryView = lazy(() => import('./views/TradeHistoryView.tsx').then((m) => ({ default: m.TradeHistoryView })));
const ChartView = lazy(() => import('./views/ChartView.tsx').then((m) => ({ default: m.ChartView })));
const ReflectionsView = lazy(() => import('./views/ReflectionsView.tsx').then((m) => ({ default: m.ReflectionsView })));
const DailyJournalView = lazy(() => import('./views/DailyJournalView.tsx').then((m) => ({ default: m.DailyJournalView })));
const AnalyticsView = lazy(() => import('./views/AnalyticsView.tsx').then((m) => ({ default: m.AnalyticsView })));
const AIInsightsView = lazy(() => import('./views/AIInsightsView.tsx').then((m) => ({ default: m.AIInsightsView })));
const CalendarView = lazy(() => import('./views/CalendarView.tsx').then((m) => ({ default: m.CalendarView })));
const ReportsView = lazy(() => import('./views/ReportsView.tsx').then((m) => ({ default: m.ReportsView })));
const SettingsView = lazy(() => import('./views/SettingsView.tsx').then((m) => ({ default: m.SettingsView })));

type NavKey =
  | 'dashboard'
  | 'accounts'
  | 'history'
  | 'chart'
  | 'journal'
  | 'daily'
  | 'analytics'
  | 'ai'
  | 'calendar'
  | 'reports'
  | 'settings';

const NAV_ITEMS: Array<{ key: NavKey; label: string; icon: React.ComponentType<{ className?: string }>; group?: string }> = [
  { key: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { key: 'accounts', label: 'Accounts', icon: Landmark, group: 'Trading' },
  { key: 'history', label: 'Trade History', icon: History },
  { key: 'chart', label: 'Chart', icon: CandlestickChart },
  { key: 'journal', label: 'Reflections', icon: BookOpen, group: 'Journal' },
  { key: 'daily', label: 'Daily Journal', icon: NotebookPen },
  { key: 'analytics', label: 'Analytics', icon: BarChart3, group: 'Insights' },
  { key: 'calendar', label: 'Calendar', icon: CalendarDays },
  { key: 'ai', label: 'AI Insights', icon: Sparkles },
  { key: 'reports', label: 'Reports', icon: FileSpreadsheet },
  { key: 'settings', label: 'Settings', icon: Settings, group: 'Account' },
];

const MOBILE_TABS: NavKey[] = ['dashboard', 'accounts', 'history', 'journal'];

const isNavKey = (v: string): v is NavKey => NAV_ITEMS.some((n) => n.key === v);

function readTabFromHash(): NavKey {
  if (typeof window === 'undefined') return 'dashboard';
  const h = window.location.hash.replace(/^#\/?/, '');
  return isNavKey(h) ? h : 'dashboard';
}

export default function App() {
  const [emailAuthLink, setEmailAuthLink] = useState(() => initialEmailAuthLink);
  useEffect(forgetInitialEmailAuthLink, []);
  const [emailLinkSequence, setEmailLinkSequence] = useState(0);
  const [preferRecoveryCode, setPreferRecoveryCode] = useState(false);
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null);
  const [isUnlocked, setIsUnlocked] = useState(false);
  const [data, setData] = useState<BootstrapPayload | null>(null);
  const [loadingData, setLoadingData] = useState(false);

  const [activeTab, setActiveTab] = useState<NavKey>(readTabFromHash);
  const [openLinkFormOnAccounts, setOpenLinkFormOnAccounts] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [filters, setFilters] = useState<FilterState>(EMPTY_FILTERS);
  const [selectedTradeKey, setSelectedTradeKey] = useState<string | null>(null);
  const [chartFocus, setChartFocus] = useState<{ key: string; nonce: number } | null>(null);
  const [selectedDailyDate, setSelectedDailyDate] = useState(() => todayIso(DEFAULT_SETTINGS.displayTimeZone));
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);

  const [syncingAccountId, setSyncingAccountId] = useState<string | null>(null);
  const [syncingAll, setSyncingAll] = useState(false);
  const [wake, setWake] = useState(getLastWake());
  useEffect(() => subscribeWake(() => setWake(getLastWake())), []);
  const [promptOpen, setPromptOpen] = useState(false);
  const [promptQueue, setPromptQueue] = useState<string[]>([]);
  const promptChecked = useRef(false);
  const [banner, setBanner] = useState<{ type: 'info' | 'error'; text: string } | null>(null);

  const settings = data?.settings ?? DEFAULT_SETTINGS;

  // Tabs live in the URL hash so reload, back/forward and bookmarks all land on the right page.
  const navigateTo = useCallback((key: NavKey) => {
    setActiveTab(key);
    const next = `#/${key}`;
    if (typeof window !== 'undefined' && window.location.hash !== next) window.location.hash = next;
  }, []);

  useEffect(() => {
    const onHash = () => {
      const link = readEmailAuthLink();
      if (link) {
        setEmailAuthLink(link);
        setEmailLinkSequence((n) => n + 1);
      } else {
        setActiveTab(readTabFromHash());
      }
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    const label = NAV_ITEMS.find((n) => n.key === activeTab)?.label ?? 'Dashboard';
    document.title = `${label} · CurrencyFied`;
  }, [activeTab]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Apply theme & font-size accessibility classes cleanly to <html>
  const themeAppliedOnce = React.useRef(false);
  useEffect(() => {
    const html = document.documentElement;
    if (themeAppliedOnce.current) {
      // brief cross-fade so switching light/dark feels smooth instead of snapping
      html.classList.add('lfx-theme-transition');
      window.setTimeout(() => html.classList.remove('lfx-theme-transition'), 600);
    }
    themeAppliedOnce.current = true;
    html.classList.toggle('dark', settings.theme === 'dark');
    html.classList.remove('font-size-sm', 'font-size-md', 'font-size-lg');
    html.classList.add(`font-size-${settings.fontSize || 'md'}`);
  }, [settings.theme, settings.fontSize]);

  const checkAuth = useCallback(async () => {
    try {
      const status = await api.getAuthStatus();
      setAuthStatus(status);
      setIsUnlocked(status.authenticated);
    } catch {
      setAuthStatus({
        initialized: false,
        envProtected: false,
        authenticated: false,
        sessionTimeoutMinutes: 60,
      });
    }
  }, []);

  const loadBootstrap = useCallback(async () => {
    setLoadingData(true);
    try {
      const payload = await api.bootstrap();
      setData(payload);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to load trading journal data.',
      });
    } finally {
      setLoadingData(false);
    }
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setIsUnlocked(false);
      setData(null);
      checkAuth();
    });
    checkAuth();
  }, [checkAuth]);

  useEffect(() => {
    if (isUnlocked && !authStatus?.user?.emailVerificationRequired && !data && (!emailAuthLink || !authStatus?.multiUser)) {
      loadBootstrap();
    }
  }, [isUnlocked, data, emailAuthLink, authStatus?.multiUser, authStatus?.user?.emailVerificationRequired, loadBootstrap]);

  // Release the first-load overlay only after the existing initial auth/data gate settles.
  // The approved loader itself is rendered by index.html before React starts.
  useEffect(() => {
    if (!authStatus) return;
    const needsBootstrap = isUnlocked && !authStatus.user?.emailVerificationRequired && (!emailAuthLink || !authStatus.multiUser);
    if (!needsBootstrap || data || banner?.type === 'error') {
      document.dispatchEvent(new Event('currencyfied:ready'));
    }
  }, [authStatus, isUnlocked, emailAuthLink, data, banner?.type]);

  // While a managed account is being verified or synced, check every 15 seconds so the status updates itself.
  const hasPendingManagedSync = Boolean(
    data?.accounts.some((a) => a.connectionType === 'managed' && (a.syncState === 'verifying' || a.syncState === 'syncing')),
  );

  // New trades pushed by a live collector (or a finished cloud sync) while the page is open: a tiny "pulse" request every
  // 15s tells us whether anything changed, and only then is the journal reloaded. Pending cloud syncs reload every 5s.
  const pulseRef = useRef<string | null>(null);
  useEffect(() => {
    if (!isUnlocked || authStatus?.user?.emailVerificationRequired) return;
    let stopped = false;
    const tick = async () => {
      if (stopped || document.visibilityState !== 'visible' || syncingAll || syncingAccountId) return;
      try {
        if (hasPendingManagedSync) {
          const next = await api.bootstrap();
          if (!stopped) setData(next);
          return;
        }
        const { pulse } = await api.syncPulse();
        if (stopped) return;
        const changed = pulseRef.current !== pulse;
        pulseRef.current = pulse;
        if (changed) {
          const next = await api.bootstrap();
          if (!stopped) setData(next);
        }
      } catch {
        /* offline or signed out: the next tick tries again */
      }
    };
    const id = window.setInterval(tick, hasPendingManagedSync ? 5_000 : 15_000);
    const onVisible = () => { if (document.visibilityState === 'visible') void tick(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { stopped = true; window.clearInterval(id); document.removeEventListener('visibilitychange', onVisible); };
  }, [isUnlocked, authStatus?.user?.emailVerificationRequired, syncingAll, syncingAccountId, hasPendingManagedSync]);

  // Reconstruct all closed trades from raw MT5 deals grouped by Position ID
  const { closedTrades: allClosedTrades } = useMemo(() => {
    if (!data) return { closedTrades: [], unsupportedDealNotices: [] };
    return buildClosedTrades(
      data.deals,
      data.accounts,
      data.journals,
      data.openPositions,
      data.settings,
    );
  }, [data]);

  const availableSymbols = useMemo(
    () => Array.from(new Set(allClosedTrades.map((t) => t.symbol))).sort(),
    [allClosedTrades],
  );

  const availableStrategies = useMemo(() => {
    const set = new Set<string>();
    for (const t of allClosedTrades) {
      set.add(t.journal?.strategy?.trim() || 'Untagged');
    }
    return Array.from(set).sort();
  }, [allClosedTrades]);

  const reflectStrategies = useMemo(
    () => Array.from(new Set(allClosedTrades.map((t) => t.journal?.strategy?.trim() || '').filter(Boolean))).sort(),
    [allClosedTrades],
  );
  const pendingReflections = useMemo(() => pendingTrades(allClosedTrades), [allClosedTrades]);
  const tradeCounts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const t of allClosedTrades) c[t.accountId] = (c[t.accountId] ?? 0) + 1;
    return c;
  }, [allClosedTrades]);

  // After new trades arrive, offer the questions once per trade (remembered in this browser).
  useEffect(() => {
    if (!data || allClosedTrades.length === 0) return;
    let seen: string[] = [];
    try { seen = JSON.parse(localStorage.getItem('currencyfied.reflectSeen') || '[]'); } catch { /* storage unavailable */ }
    const seenSet = new Set(seen);
    const fresh = recentUnanswered(allClosedTrades, Date.now()).filter((t) => !seenSet.has(t.key));
    if (fresh.length === 0) return;
    if (!promptChecked.current && hasPendingManagedSync) return;
    promptChecked.current = true;
    if (!promptOpen) {
      setPromptQueue(fresh.slice(0, 10).map((t) => t.key));
      setPromptOpen(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allClosedTrades]);

  function closePrompt() {
    try {
      const seen = new Set<string>(JSON.parse(localStorage.getItem('currencyfied.reflectSeen') || '[]'));
      promptQueue.forEach((k) => seen.add(k));
      localStorage.setItem('currencyfied.reflectSeen', JSON.stringify(Array.from(seen).slice(-2000)));
    } catch { /* storage unavailable */ }
    setPromptOpen(false);
  }

  async function saveReflection(trade: ClosedTrade, v: ReflectionValues, dismissed: boolean) {
    const { accountId: _a, positionId: _p, updatedAtUtc: _u, ...rest } = (trade.journal ?? {}) as TradeJournalEntry;
    await handleSaveTradeJournal(trade.accountId, trade.positionId, {
      ...(rest as Omit<TradeJournalEntry, 'accountId' | 'positionId' | 'updatedAtUtc'>),
      tags: rest.tags ?? [], notes: rest.notes ?? '',
      strategy: v.strategy, rationale: v.rationale, entryConfirmation: v.entryConfirmation,
      followedPlan: v.followedPlan, emotions: v.emotions, lessonsLearned: v.lessonsLearned, mistakes: v.mistakes,
      reflectionDismissed: dismissed,
    });
  }

  // Apply real-time filters
  const filteredClosedTrades = useMemo(() => {
    return allClosedTrades.filter((t) => {
      if (filters.accountId !== 'all' && t.accountId !== filters.accountId) return false;
      if (filters.symbol !== 'all' && t.symbol !== filters.symbol) return false;
      const strat = t.journal?.strategy?.trim() || 'Untagged';
      if (filters.strategy !== 'all' && strat !== filters.strategy) return false;
      if (filters.session !== 'all' && t.session !== filters.session) return false;
      if (filters.outcome !== 'all' && t.outcome !== filters.outcome) return false;
      if (filters.direction !== 'all' && t.direction !== filters.direction) return false;
      if (filters.minProfit !== '' && Number.isFinite(Number(filters.minProfit)) && t.netProfit < Number(filters.minProfit)) return false;
      if (filters.maxProfit !== '' && Number.isFinite(Number(filters.maxProfit)) && t.netProfit > Number(filters.maxProfit)) return false;
      const day = getIsoDayInZone(t.closeTimeUtc, settings.displayTimeZone);
      if (filters.dateFrom && day < filters.dateFrom) return false;
      if (filters.dateTo && day > filters.dateTo) return false;
      if (filters.search.trim()) {
        const q = filters.search.toLowerCase();
        const hay = [
          String(t.positionId),
          t.symbol,
          t.direction,
          t.accountName,
          strat,
          (t.journal?.tags ?? []).join(' '),
          t.journal?.notes ?? '',
          t.journal?.rationale ?? '',
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allClosedTrades, filters, settings.displayTimeZone]);

  const filteredOpenPositions = useMemo(() => {
    if (!data) return [];
    return data.openPositions.filter((p) => {
      if (filters.accountId !== 'all' && p.accountId !== filters.accountId) return false;
      if (filters.symbol !== 'all' && p.symbol !== filters.symbol) return false;
      return true;
    });
  }, [data, filters.accountId, filters.symbol]);

  const filteredBalanceOps = useMemo(() => {
    if (!data) return [];
    return data.balanceOperations.filter((op) => {
      if (filters.accountId !== 'all' && op.accountId !== filters.accountId) return false;
      const day = getIsoDayInZone(op.utcTime, settings.displayTimeZone);
      if (filters.dateFrom && day < filters.dateFrom) return false;
      if (filters.dateTo && day > filters.dateTo) return false;
      return true;
    });
  }, [data, filters.accountId, filters.dateFrom, filters.dateTo, settings.displayTimeZone]);

  const filteredAccounts = useMemo(() => {
    if (!data) return [];
    return filters.accountId === 'all'
      ? data.accounts
      : data.accounts.filter((a) => a.id === filters.accountId);
  }, [data, filters.accountId]);

  const computedMetrics = useMemo(() => {
    return computePerformanceMetrics(
      filteredClosedTrades,
      filteredBalanceOps,
      filteredOpenPositions,
      filteredAccounts,
      settings,
    );
  }, [filteredClosedTrades, filteredBalanceOps, filteredOpenPositions, filteredAccounts, settings]);

  const selectedTrade: ClosedTrade | null = useMemo(() => {
    if (!selectedTradeKey) return null;
    return allClosedTrades.find((t) => t.key === selectedTradeKey) ?? null;
  }, [allClosedTrades, selectedTradeKey]);

  const handleRefreshBootstrap = useCallback((payload?: unknown) => {
    if (payload && typeof payload === 'object' && 'accounts' in payload) {
      setData(payload as BootstrapPayload);
    } else {
      loadBootstrap();
    }
  }, [loadBootstrap]);

  async function handleSyncSingleAccount(
    accountId: string,
    opts?: { mode?: 'incremental' | 'reimport'; simulatePartialFailure?: boolean },
  ) {
    setSyncingAccountId(accountId);
    setBanner(null);
    try {
      const res = await api.syncAccount(accountId, opts);
      setData(res.payload);
      setBanner({ type: 'info', text: res.message });
    } catch (err) {
      const e = err as Error & { payload?: BootstrapPayload };
      if (e.payload) setData(e.payload);
      setBanner({ type: 'error', text: e.message || 'Synchronisation failed.' });
    } finally {
      setSyncingAccountId(null);
    }
  }

  async function handleSyncAllActive() {
    if (!data || data.accounts.length === 0 || syncingAll) return;
    setSyncingAll(true);
    setBanner(null);
    const targets =
      filters.accountId === 'all'
        ? data.accounts
        : data.accounts.filter((a) => a.id === filters.accountId);
    // Collector and CSV accounts are fed by push/import, so for them "sync" means "fetch what arrived".
    const pullable = targets.filter(
      (a) => a.connectionType !== 'collector' && a.connectionType !== 'csv_import',
    );
    try {
      let latest: BootstrapPayload | null = null;
      for (const acc of pullable) {
        const res = await api.syncAccount(acc.id, { mode: 'incremental' });
        latest = res.payload;
      }
      latest = latest ?? (await api.bootstrap());
      if (pullable.length > 0 && pullable.length < targets.length) latest = await api.bootstrap();
      setData(latest);
      const pushed = latest.accounts.filter((a) => targets.some((t) => t.id === a.id));
      const newest = pushed
        .map((a) => a.lastSyncUtc)
        .filter((v): v is string => Boolean(v))
        .sort()
        .pop();
      const fresh = dataFreshness(newest ?? null);
      setBanner({
        type: 'info',
        text:
          pullable.length === 0
            ? newest
              ? `Up to date. Latest data from your MT5 collector arrived ${fresh.label}.`
              : 'No data received from the collector yet. Run the collector (or the GitHub MT5 Auto Sync) to push trades.'
            : `Synchronised ${pullable.length} account${pullable.length === 1 ? '' : 's'} (duplicate-safe).`,
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'MT5 synchronisation error.',
      });
    } finally {
      setSyncingAll(false);
    }
  }

  async function handleSaveTradeJournal(
    accountId: string,
    positionId: number,
    entry: Omit<TradeJournalEntry, 'accountId' | 'positionId' | 'updatedAtUtc'>,
  ) {
    try {
      const payload = await api.saveTradeJournal(accountId, positionId, entry);
      setData(payload);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to save trade journal.',
      });
      throw err;
    }
  }

  async function handleSaveDailyJournal(
    date: string,
    entry: Omit<DailyJournalEntry, 'date' | 'updatedAtUtc'>,
  ) {
    try {
      const payload = await api.saveDailyJournal(date, entry);
      setData(payload);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to save daily journal.',
      });
      throw err;
    }
  }

  async function handleSaveReview(id: string, review: Omit<PeriodicReview, 'id' | 'updatedAtUtc'>) {
    try {
      const payload = await api.savePeriodicReview(id, review);
      setData(payload);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to save periodic review.',
      });
      throw err;
    }
  }

  async function handleAddCalendarEvent(ev: Omit<CalendarEventMarker, 'id'>) {
    try {
      const payload = await api.addCalendarEvent(ev);
      setData(payload);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to add calendar event.',
      });
      throw err;
    }
  }

  async function handleDeleteCalendarEvent(id: string) {
    try {
      const payload = await api.deleteCalendarEvent(id);
      setData(payload);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to delete calendar event.',
      });
    }
  }

  async function handleSaveSettings(next: Partial<UserSettings>) {
    try {
      const payload = await api.saveSettings(next);
      setData(payload);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to save preferences.',
      });
    }
  }

  async function handleLockSession() {
    try {
      await api.logout();
    } finally {
      setAuthToken(null);
      setIsUnlocked(false);
      setData(null);
      checkAuth();
    }
  }

  if (!authStatus) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-4 text-xs text-slate-500 dark:text-slate-400" role="status">
        <BrandMark size={44} />
        <span className="font-display tracking-wide">Initialising CurrencyFied…</span>
      </div>
    );
  }

  if (authStatus.multiUser && emailAuthLink?.kind === 'reset') {
    return (
      <PasswordRecoveryFlow
        key={emailLinkSequence} emailEnabled={Boolean(authStatus.auth?.emailRecovery)} resetToken={emailAuthLink.token}
        onBackToSignIn={() => { setEmailAuthLink(null); void checkAuth(); }}
        onResetComplete={() => {
          setEmailAuthLink(null);
          setIsUnlocked(false);
          setData(null);
          void checkAuth();
        }}
        onUseRecoveryCode={authStatus.auth?.emailOnlyRecovery ? undefined : () => {
          setPreferRecoveryCode(true);
          setEmailAuthLink(null);
          if (isUnlocked) void handleLockSession();
        }}
      />
    );
  }

  if (authStatus.multiUser && isUnlocked && emailAuthLink?.kind === 'verify') {
    return (
      <VerifyEmailFlow key={emailLinkSequence} token={emailAuthLink.token}
        onExit={() => { setEmailAuthLink(null); void checkAuth(); }}
        onSignInAgain={() => { void handleLockSession(); }}
      />
    );
  }

  if (!isUnlocked) {
    return (
      <AuthGate
        status={authStatus}
        preferRecoveryCode={preferRecoveryCode}
        verificationPending={emailAuthLink?.kind === 'verify'}
        onAuthenticated={() => {
          setPreferRecoveryCode(false);
          void checkAuth();
        }}
      />
    );
  }

  if (authStatus.multiUser && authStatus.user?.emailVerificationRequired) {
    return <VerifyEmailPrompt email={authStatus.user.email}
      emailEnabled={Boolean(authStatus.auth?.emailRecovery)}
      onSignOut={() => { void handleLockSession(); }} onRefresh={() => { void checkAuth(); }} />;
  }

  const paletteItems: PaletteItem[] = [
    ...NAV_ITEMS.map((n) => ({
      id: `nav-${n.key}`,
      label: n.label,
      hint: 'Go to page',
      icon: n.icon,
      run: () => navigateTo(n.key),
    })),
    { id: 'act-refresh', label: 'Refresh data', hint: 'Action', icon: RefreshCw, run: () => void handleSyncAllActive() },
    {
      id: 'act-theme',
      label: settings.theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme',
      hint: 'Action',
      icon: settings.theme === 'dark' ? Sun : Moon,
      run: () => void handleSaveSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' }),
    },
    { id: 'act-guide', label: 'MT5 connection guide', hint: 'Action', icon: HelpCircle, run: () => setShowOnboarding(true) },
    { id: 'act-lock', label: 'Lock vault', hint: 'Action', icon: LogOut, run: () => void handleLockSession() },
  ];

  const activeNavLabel = NAV_ITEMS.find((n) => n.key === activeTab)?.label ?? 'Dashboard';
  const signOutLabel = authStatus?.multiUser ? 'Sign out' : 'Lock Vault';
  const isDarkTheme = settings.theme === 'dark';

  const SideButton = ({ onClick, icon: Icon, label }: { onClick: () => void; icon: React.ComponentType<{ className?: string }>; label: string }) => (
    <button
      type="button"
      onClick={onClick}
      className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-900/5 dark:hover:bg-white/5 rounded-lg whitespace-nowrap"
    >
      <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </button>
  );

  const navList = (idPrefix: string, onPick?: () => void) => (
    <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-0.5" aria-label="Pages">
      {NAV_ITEMS.map((item) => {
        const Icon = item.icon;
        const active = activeTab === item.key;
        return (
          <React.Fragment key={item.key}>
            {item.group && <p className="px-3 pt-4 pb-1 text-[11px] font-medium text-slate-400 dark:text-slate-500">{item.group}</p>}
          <button
            type="button"
            onClick={() => {
              navigateTo(item.key);
              onPick?.();
            }}
            aria-current={active ? 'page' : undefined}
            className={`group relative w-full flex items-center gap-3 px-3 py-2.5 text-[13px] font-medium rounded-lg whitespace-nowrap ${
              active ? 'text-slate-900 dark:text-white' : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {active && (
              <m.span
                layoutId={`${idPrefix}-nav-pill`}
                className="absolute inset-0 rounded-lg bg-gradient-to-r from-blue-500/15 via-blue-500/10 to-aqua-500/10 ring-1 ring-blue-500/25 dark:ring-blue-400/25"
                transition={{ type: 'spring', stiffness: 420, damping: 34 }}
              />
            )}
            {active && (
              <m.span
                layoutId={`${idPrefix}-nav-bar`}
                className="absolute left-0 top-2 bottom-2 w-[3px] rounded-full bg-gradient-to-b from-blue-500 to-aqua-500"
                transition={{ type: 'spring', stiffness: 420, damping: 34 }}
              />
            )}
            <Icon className={`relative w-[18px] h-[18px] shrink-0 transition-colors ${active ? 'text-blue-600 dark:text-blue-300' : 'group-hover:text-blue-600 dark:group-hover:text-blue-300'}`} aria-hidden="true" />
            <span className="relative">{item.label}</span>
            {item.key === 'journal' && pendingReflections.length > 0 && (
              <span className="relative ml-auto text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300" aria-label={`${pendingReflections.length} trades to reflect on`}>{pendingReflections.length > 99 ? '99+' : pendingReflections.length}</span>
            )}
          </button>
          </React.Fragment>
        );
      })}
    </nav>
  );

  return (
    <div className="min-h-screen text-slate-900 dark:text-slate-100 flex">
      {/* Desktop Sidebar */}
      <aside
        aria-label="Primary portal navigation"
        className="hidden lg:flex lg:flex-col w-64 shrink-0 lfx-glass border-y-0 border-l-0 sticky top-0 h-screen z-20"
      >
        <div className="h-16 px-5 flex items-center gap-3">
          <BrandMark size={30} />
          <span className="font-display text-[1.15rem] font-semibold tracking-tight text-slate-900 dark:text-white whitespace-nowrap">
            Currency<span className="lfx-gradient-text">Fied</span>
          </span>
        </div>
        <div className="lfx-hairline mx-5 opacity-60" />

        {navList('desk')}

        <div className="p-3 border-t border-slate-900/5 dark:border-white/5 space-y-0.5">
          <SideButton onClick={() => handleSaveSettings({ theme: isDarkTheme ? 'light' : 'dark' })} icon={isDarkTheme ? Sun : Moon} label={isDarkTheme ? 'Light Theme' : 'Dark Theme'} />
          <SideButton onClick={() => setShowOnboarding(true)} icon={HelpCircle} label="MT5 Guide" />
          <SideButton onClick={handleLockSession} icon={LogOut} label={signOutLabel} />
        </div>
      </aside>

      {/* Mobile Navigation Drawer */}
      <AnimatePresence>
        {mobileNavOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex">
            <m.div
              className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm"
              onClick={() => setMobileNavOpen(false)}
              aria-hidden="true"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
            />
            <m.aside
              role="dialog"
              aria-modal="true"
              aria-label="Navigation menu"
              className="relative z-10 w-72 max-w-[85vw] lfx-glass !bg-white/95 dark:!bg-slate-950/95 h-full flex flex-col"
              initial={{ x: '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: '-100%' }}
              transition={{ type: 'spring', stiffness: 380, damping: 38 }}
            >
              <div className="h-16 px-4 flex items-center justify-between">
                <span className="flex items-center gap-2.5">
                  <BrandMark size={28} />
                  <span className="font-display text-lg font-semibold">
                    Currency<span className="lfx-gradient-text">Fied</span>
                  </span>
                </span>
                <button type="button" onClick={() => setMobileNavOpen(false)} aria-label="Close navigation menu" className="p-2 text-slate-500">
                  <X className="w-5 h-5" />
                </button>
              </div>
              {navList('drawer', () => setMobileNavOpen(false))}
              <div className="p-3 border-t border-slate-900/5 dark:border-white/5 space-y-0.5">
                <SideButton onClick={() => handleSaveSettings({ theme: isDarkTheme ? 'light' : 'dark' })} icon={isDarkTheme ? Sun : Moon} label={isDarkTheme ? 'Light Theme' : 'Dark Theme'} />
                <SideButton onClick={handleLockSession} icon={LogOut} label={signOutLabel} />
              </div>
            </m.aside>
          </div>
        )}
      </AnimatePresence>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 h-16 lfx-glass border-x-0 border-t-0 px-4 lg:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 -ml-2 text-slate-600 dark:text-slate-300"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 truncate">
              <span className="lg:hidden flex items-center gap-2 font-display font-semibold text-slate-900 dark:text-slate-100">
                <BrandMark size={22} />
                <span className="sr-only">CurrencyFied</span>
              </span>
              <span className="hidden lg:inline">{authStatus?.user?.displayName ? `${authStatus.user.displayName}'s journal` : 'Personal MT5 Journal'}</span>
              <span className="hidden lg:inline text-slate-300 dark:text-slate-600" aria-hidden="true">/</span>
              <span className="font-display text-sm font-semibold text-slate-900 dark:text-slate-50 truncate">{activeNavLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            {data && data.accounts.length > 0 && (
              <select
                aria-label="Active MT5 account scope"
                value={filters.accountId}
                onChange={(e) => setFilters((f) => ({ ...f, accountId: e.target.value }))}
                className="hidden sm:block px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700/80 bg-white/70 dark:bg-slate-900/70 text-slate-800 dark:text-slate-100 max-w-[210px] truncate"
              >
                <option value="all">All Accounts ({data.accounts.length})</option>
                {data.accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.friendlyName}
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              aria-label="Open quick navigation (Ctrl or Command + K)"
              className="inline-flex items-center gap-2 px-2.5 md:px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700/80 bg-white/70 dark:bg-slate-900/70 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:border-blue-500/50"
            >
              <Search className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="hidden md:inline">Search</span>
              <kbd className="hidden md:inline text-[10px] px-1.5 rounded border border-slate-200 dark:border-slate-600 font-mono">Ctrl K</kbd>
            </button>

            <button
              type="button"
              disabled={syncingAll || !data || data.accounts.length === 0}
              onClick={handleSyncAllActive}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-slate-900 text-white disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncingAll ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span className="hidden sm:inline">{syncingAll ? 'Refreshing...' : 'Refresh'}</span>
              <span className="sm:hidden sr-only">Refresh</span>
            </button>
          </div>
        </header>

        {data && (
          <SyncStatusBanner accounts={data.accounts} wake={wake} tradeCounts={tradeCounts} onOpenAccounts={() => navigateTo('accounts')} />
        )}

        {/* Status / Sync Toast Banner */}
        <AnimatePresence initial={false}>
          {banner && (
            <m.div
              key={banner.text}
              role={banner.type === 'error' ? 'alert' : 'status'}
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.25 }}
              className={`overflow-hidden border-b ${
                banner.type === 'error'
                  ? 'bg-red-50/90 dark:bg-red-950/50 border-red-200 dark:border-red-900 text-red-800 dark:text-red-300'
                  : 'bg-emerald-50/90 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-300'
              }`}
            >
              <div className="px-4 lg:px-8 py-2.5 text-xs flex items-center justify-between gap-4">
                <span>{banner.text}</span>
                <button type="button" onClick={() => setBanner(null)} aria-label="Dismiss message" className="p-0.5 opacity-75 hover:opacity-100">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </m.div>
          )}
        </AnimatePresence>

        {/* Viewport Content */}
        <main className="flex-1 p-4 lg:p-8 pb-28 lg:pb-8 max-w-[1440px] w-full mx-auto">
          {loadingData && !data ? (
            <PageSkeleton />
          ) : data ? (
            <Suspense fallback={<PageSkeleton />}>
              <PageTransition pageKey={activeTab}>
              {activeTab === 'dashboard' && (
                <DashboardView
                  accounts={filteredAccounts}
                  closedTrades={filteredClosedTrades}
                  openPositions={filteredOpenPositions}
                  metrics={computedMetrics}
                  settings={settings}
                  onSelectTrade={(t) => setSelectedTradeKey(t.key)}
                  onNavigate={(tab) => {
                    if (tab === 'accounts:link') {
                      setOpenLinkFormOnAccounts(true);
                      navigateTo('accounts');
                    } else {
                      navigateTo(tab as NavKey);
                    }
                  }}
                />
              )}

              {activeTab === 'accounts' && (
                <AccountsView
                  accounts={data.accounts}
                  closedTrades={allClosedTrades}
                  openPositions={data.openPositions}
                  balanceOperations={data.balanceOperations}
                  settings={settings}
                  onRefreshBootstrap={handleRefreshBootstrap}
                  onSyncAccount={handleSyncSingleAccount}
                  syncingAccountId={syncingAccountId}
                  initialOpenLinkForm={openLinkFormOnAccounts}
                  onConsumeInitialOpenLinkForm={() => setOpenLinkFormOnAccounts(false)}
                  managedConnect={Boolean(authStatus?.multiUser)}
                  masterConsent={authStatus?.masterConsent}
                />
              )}

              {activeTab === 'history' && (
                <TradeHistoryView
                  closedTrades={filteredClosedTrades}
                  openPositions={filteredOpenPositions}
                  accounts={data.accounts}
                  symbols={availableSymbols}
                  strategies={availableStrategies}
                  filters={filters}
                  onFiltersChange={setFilters}
                  settings={settings}
                  onSelectTrade={(t) => setSelectedTradeKey(t.key)}
                />
              )}

              {activeTab === 'chart' && (
                <ChartView
                  accounts={data.accounts}
                  closedTrades={allClosedTrades}
                  settings={settings}
                  focusTrade={chartFocus}
                  onOpenTrade={(t) => setSelectedTradeKey(t.key)}
                />
              )}

              {activeTab === 'journal' && (
                <ReflectionsView
                  closedTrades={filteredClosedTrades}
                  settings={settings}
                  onSelectTrade={(t) => setSelectedTradeKey(t.key)}
                  onStartQueue={() => { setPromptQueue(pendingReflections.slice(0, 10).map((t) => t.key)); setPromptOpen(true); }}
                />
              )}

              {activeTab === 'daily' && (
                <DailyJournalView
                  selectedDate={selectedDailyDate}
                  onSelectDate={setSelectedDailyDate}
                  dailyJournals={data.dailyJournals}
                  periodicReviews={data.periodicReviews}
                  closedTrades={allClosedTrades}
                  settings={settings}
                  onSaveDaily={handleSaveDailyJournal}
                  onSaveReview={handleSaveReview}
                  onSelectTrade={(t) => setSelectedTradeKey(t.key)}
                />
              )}

              {activeTab === 'analytics' && (
                <AnalyticsView
                  closedTrades={filteredClosedTrades}
                  metrics={computedMetrics}
                  accounts={data.accounts}
                  symbols={availableSymbols}
                  strategies={availableStrategies}
                  filters={filters}
                  onFiltersChange={setFilters}
                  settings={settings}
                />
              )}

              {activeTab === 'ai' && (
                <AIInsightsView
                  accounts={data.accounts}
                  closedTrades={filteredClosedTrades}
                  metrics={computedMetrics}
                  settings={settings}
                  onSelectTrade={(t) => setSelectedTradeKey(t.key)}
                />
              )}

              {activeTab === 'calendar' && (
                <CalendarView
                  closedTrades={filteredClosedTrades}
                  dailyJournals={data.dailyJournals}
                  calendarEvents={data.calendarEvents}
                  settings={settings}
                  onOpenDayJournal={(date) => {
                    setSelectedDailyDate(date);
                    navigateTo('daily');
                  }}
                  onAddEvent={handleAddCalendarEvent}
                  onDeleteEvent={handleDeleteCalendarEvent}
                />
              )}

              {activeTab === 'reports' && (
                <ReportsView
                  accounts={data.accounts}
                  allClosedTrades={allClosedTrades}
                  filteredTrades={filteredClosedTrades}
                  deals={data.deals}
                  balanceOperations={data.balanceOperations}
                  openPositions={data.openPositions}
                  settings={settings}
                  onRefreshBootstrap={handleRefreshBootstrap}
                />
              )}

              {activeTab === 'settings' && (
                <SettingsView
                  settings={settings}
                  auditLogs={data.auditLogs}
                  onSaveSettings={handleSaveSettings}
                  onRefreshBootstrap={handleRefreshBootstrap}
                  user={authStatus?.multiUser ? authStatus.user : null}
                  onSignedOut={() => {
                    setAuthToken(null);
                    setIsUnlocked(false);
                    setData(null);
                    checkAuth();
                  }}
                />
              )}
              </PageTransition>
            </Suspense>
          ) : null}
        </main>
      </div>

      {/* Mobile bottom tab bar: the four most-used pages + menu */}
      <nav
        aria-label="Quick pages"
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 lfx-glass border-x-0 border-b-0 lfx-safe-bottom"
      >
        <ul className="grid grid-cols-5">
          {MOBILE_TABS.map((key) => {
            const item = NAV_ITEMS.find((n) => n.key === key)!;
            const Icon = item.icon;
            const active = activeTab === key;
            return (
              <li key={key}>
                <button
                  type="button"
                  onClick={() => navigateTo(key)}
                  aria-current={active ? 'page' : undefined}
                  className={`relative w-full flex flex-col items-center gap-0.5 pt-2.5 pb-1.5 text-[10px] font-medium ${
                    active ? 'text-blue-600 dark:text-blue-300' : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {active && <m.span layoutId="tab-dot" className="absolute top-0 h-[3px] w-8 rounded-full bg-gradient-to-r from-blue-500 to-aqua-500" />}
                  <Icon className="w-5 h-5" aria-hidden="true" />
                  <span>{item.label.replace('Trade ', '')}</span>
                </button>
              </li>
            );
          })}
          <li>
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="w-full flex flex-col items-center gap-0.5 pt-2.5 pb-1.5 text-[10px] font-medium text-slate-500 dark:text-slate-400"
            >
              <Menu className="w-5 h-5" aria-hidden="true" />
              <span>More</span>
            </button>
          </li>
        </ul>
      </nav>

      {/* Trade Detail & Journal Drawer */}
      <TradeDetailDrawer
        trade={selectedTrade}
        strategies={reflectStrategies}
        settings={settings}
        onClose={() => setSelectedTradeKey(null)}
        onViewChart={(t) => {
          setChartFocus({ key: t.key, nonce: Date.now() });
          setSelectedTradeKey(null);
          navigateTo('chart');
        }}
        onSaveJournal={handleSaveTradeJournal}
      />

      {promptOpen && (() => {
        const queued = promptQueue.map((k) => allClosedTrades.find((t) => t.key === k)).filter((t): t is ClosedTrade => Boolean(t));
        return queued.length ? (
          <ReflectionPrompt
            trades={queued}
            moreCount={Math.max(0, pendingReflections.length - queued.length)}
            settings={settings}
            strategies={reflectStrategies}
            onSave={saveReflection}
            onClose={closePrompt}
            onOpenReflections={() => { closePrompt(); navigateTo('journal'); }}
          />
        ) : null;
      })()}

      {/* On-Demand MT5 Onboarding Guide */}
      <OnboardingModal open={showOnboarding} onClose={() => setShowOnboarding(false)} />

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} items={paletteItems} />
    </div>
  );
}

