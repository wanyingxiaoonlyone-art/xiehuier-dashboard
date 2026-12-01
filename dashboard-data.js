'use strict';
window.DashboardData = (() => {
  // Store units come from Apple's official DAILY/SALES/SUMMARY report, whose report date is a
  // Pacific-Time calendar day. Event metrics above stay on the UTC calendar; the two never mix.
  const STORE_TIMEZONE = 'America/Los_Angeles';
  const SYNC_STATUSES = ['ok', 'dry_run', 'failed'];
  const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
  const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;
  const MAX_MISSING_DAYS = 31; // hard cap on what we keep in memory
  const SHOWN_MISSING_DAYS = 3; // only the most recent days are rendered
  const BEIJING_TZ = 'Asia/Shanghai';
  const SETTING_EVENT_ORDER = ['setting_changed', 'timer_restarted_after_settings', 'reminder_paused_for_meeting'];
  const SETTING_EVENT_META = Object.freeze({
    setting_changed: { label: '设置已保存', subtitle: '用户保存了新的设置值；未保存的草稿改动不会计入。' },
    timer_restarted_after_settings: { label: '保存后开始新循环', subtitle: '用户点了“保存并开始新循环”，当前倒计时会立即按新设置重启。' },
    reminder_paused_for_meeting: { label: '会议暂停提醒', subtitle: '用户在会议场景下临时暂停当前提醒。' },
  });

  function metric(value) {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
  }

  // Strict calendar date: pattern plus real-day round trip, so 2026-02-30 is rejected.
  function isoDate(value) {
    if (typeof value !== 'string' || value.length !== 10 || !ISO_DATE.test(value)) return null;
    const time = Date.parse(`${value}T00:00:00Z`);
    if (!Number.isFinite(time)) return null;
    return new Date(time).toISOString().slice(0, 10) === value ? value : null;
  }

  // Strict ISO-8601 timestamp. Returns a normalized ISO string, never the original text,
  // so no untrusted characters can reach the DOM.
  function isoTimestamp(value) {
    if (typeof value !== 'string' || value.length > 40 || !ISO_TIMESTAMP.test(value)) return null;
    const year = Number(value.slice(0, 4));
    const time = Date.parse(value);
    if (!Number.isFinite(time) || year < 2000 || year > 2100) return null;
    return new Date(time).toISOString();
  }

  function syncStatus(value) {
    return typeof value === 'string' && SYNC_STATUSES.includes(value) ? value : null;
  }

  function missingDays(value) {
    if (!Array.isArray(value)) return [];
    const days = [];
    for (const item of value.slice(-MAX_MISSING_DAYS)) {
      const day = isoDate(item);
      if (day && !days.includes(day)) days.push(day);
    }
    return days.sort();
  }

  function beijingTime(value) {
    const iso = isoTimestamp(value);
    if (!iso) return null;
    return new Intl.DateTimeFormat('zh-CN', {
      timeZone: BEIJING_TZ, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false,
    }).format(new Date(iso));
  }

  function normalize(raw) {
    if (!raw || typeof raw.meta !== 'object' || !raw.meta || !raw.summary ||
        !['daily', 'games', 'versions', 'releaseChannels', 'platforms', 'releases'].every((key) => Array.isArray(raw[key]))) {
      throw new Error('Invalid canonical RPC response');
    }
    return {
      meta: raw.meta,
      summary: {
        ...Object.fromEntries(['storeProductUnits', 'launches', 'activeDevices', 'workCompleted', 'breakCompleted']
          .map((key) => [key, metric(raw.summary[key])])),
        storeDataThrough: isoDate(raw.summary.storeDataThrough),
        storeDataTimezone: raw.summary.storeDataTimezone === STORE_TIMEZONE ? STORE_TIMEZONE : null,
        storeLastSyncAt: isoTimestamp(raw.summary.storeLastSyncAt),
        storeLastSyncStatus: syncStatus(raw.summary.storeLastSyncStatus),
        storeLastSuccessfulSyncAt: isoTimestamp(raw.summary.storeLastSuccessfulSyncAt),
        storeLastMissingDays: missingDays(raw.summary.storeLastMissingDays),
      },
      daily: raw.daily.map((item) => ({
        date: String(item.date), dau: metric(item.dau), launches: metric(item.launches),
        workCompleted: metric(item.workCompleted), breakCompleted: metric(item.breakCompleted),
      })),
      games: raw.games.map((item) => {
        const key = String(item.key ?? 'unknown');
        const names = window.DashboardGameNames || {};
        return {
          key, name: Object.hasOwn(names, key) ? names[key] : key,
          started: metric(item.started), completed: metric(item.completed), users: metric(item.users),
        };
      }),
      settings: (Array.isArray(raw.settings) ? raw.settings : []).map((item) => ({
        event: String(item.event ?? 'unknown'), uses: metric(item.uses), users: metric(item.users),
      })),
      versions: raw.versions, releaseChannels: raw.releaseChannels,
      platforms: raw.platforms.map((item) => ({ value: String(item.value), users: metric(item.users), uses: metric(item.uses) })),
      releases: raw.releases.map((item) => ({
        appVersion: String(item.app_version ?? 'unknown'), releaseChannel: String(item.release_channel ?? 'unknown'),
        platform: String(item.platform ?? 'unknown'), lastSeenAt: item.last_seen_at,
        users: metric(item.users), events: metric(item.events),
      })),
    };
  }

  // "Last successful ingestion" never comes from dry_run: the RPC's dedicated
  // storeLastSuccessfulSyncAt wins, and storeLastSyncAt is only reused when its status is ok.
  function lastSuccessful(summary) {
    if (summary.storeLastSuccessfulSyncAt) return summary.storeLastSuccessfulSyncAt;
    return summary.storeLastSyncStatus === 'ok' ? summary.storeLastSyncAt : null;
  }

  function storeSubtitle(summary) {
    const covered = summary.storeDataThrough
      ? `数据覆盖至 ${summary.storeDataThrough}${summary.storeDataTimezone ? '（PT 报表日）' : ''}`
      : '截止日期未提供';
    const parts = [`${covered}；Apple 官方日报每日北京时间 00:30 自动同步，非实时；非首次激活，也不是首次下载；全量累计，不随事件筛选变化；官方缺报表不补 0。`];

    const successAt = beijingTime(lastSuccessful(summary));
    if (successAt) parts.push(`最近成功入库 ${successAt}（北京时间）。`);

    if (summary.storeLastSyncStatus === 'failed') {
      const failedAt = beijingTime(summary.storeLastSyncAt);
      const fallback = successAt ? '以上为上次成功入库的数据。' : '暂无可确认的成功入库记录。';
      parts.push(`⚠ 最近一次同步失败${failedAt ? `（${failedAt}，北京时间）` : ''}，${fallback}`);
    } else if (summary.storeLastSyncStatus === 'dry_run') {
      parts.push('最近一次为试运行（dry_run），未写库。');
    }

    // 404 表示官方没有该日报表（未知），永远不折算成 0。
    // 只展示「已覆盖区间内」的缺口：覆盖日之后的日期已由“数据覆盖至”表达，避免刷屏。
    const throughDate = summary.storeDataThrough;
    const holes = (summary.storeLastMissingDays || []).filter((day) => !throughDate || day <= throughDate);
    if (holes.length) {
      const shown = holes.slice(-SHOWN_MISSING_DAYS);
      parts.push(holes.length > shown.length
        ? `无官方日报共 ${holes.length} 天（不计为 0），最近：${shown.join('、')}。`
        : `无官方日报：${shown.join('、')}（不计为 0）。`);
    }

    return parts.join(' ');
  }

  function view(data, days, now = new Date()) {
    const today = now.toISOString().slice(0, 10);
    const todayRow = data.daily.find((item) => item.date === today);
    // The SQL calendar contains UTC today even for a successful zero-event query.
    // Missing calendar rows are unknown, never the last recorded day's DAU or an invented zero.
    const dau = todayRow?.dau ?? null;
    const games = data.games.map((item) => ({
      ...item,
      completionRate: item.started !== null && item.started > 0 && item.completed !== null
        ? Math.round(item.completed / item.started * 1000) / 10 : null,
    })).sort((a, b) => (b.started ?? -1) - (a.started ?? -1));
    const settingsByEvent = new Map(data.settings.map((item) => [item.event, item]));
    const settingRows = [
      ...SETTING_EVENT_ORDER.map((event) => {
        const item = settingsByEvent.get(event);
        if (!item) return null;
        const meta = SETTING_EVENT_META[event] || { label: event, subtitle: '设置相关事件。' };
        return { event, ...meta, uses: item.uses, users: item.users };
      }).filter(Boolean),
      ...data.settings
        .filter((item) => !SETTING_EVENT_ORDER.includes(item.event))
        .map((item) => ({ event: item.event, label: item.event, subtitle: '设置相关事件。', uses: item.uses, users: item.users })),
    ];
    return {
      ...data, games, settingRows,
      summaryCards: [
        { label: 'App Store产品销量', value: format(data.summary.storeProductUnits, '未接入'),
          subtitle: storeSubtitle(data.summary), icon: 'storefront' },
        { label: '今日日活（DAU）', value: format(dau),
          subtitle: `${today}（UTC）的匿名安装设备数。`, icon: 'stacked_line_chart' },
        { label: '启动次数', value: format(data.summary.launches),
          subtitle: `最近 ${days} 天、当前筛选内的 app_opened 次数。`, icon: 'play_circle' },
        { label: '工作完成次数', value: format(data.summary.workCompleted),
          subtitle: `最近 ${days} 天、当前筛选内的 work_completed 次数。`, icon: 'sports_score' },
      ],
    };
  }
  function format(value, fallback = '—') {
    return metric(value) === null ? fallback : new Intl.NumberFormat('zh-CN').format(value);
  }
  function escapeHTML(value) {
    return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  }
  return { normalize, view, format, escapeHTML };
})();
